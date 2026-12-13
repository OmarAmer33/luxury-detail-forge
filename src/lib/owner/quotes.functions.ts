import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertOwner } from "@/server/owner/guard.server";
import { quoteSendingEnabled } from "@/server/owner/quote-switch.server";
import { dbTokenStore, mintSendToken } from "@/server/owner/quote-token.server";
import { quoteHash, sendBlockers, type MapRow } from "./quotes";
import {
  draftInputSchema,
  lineSchema,
  ownerPriceRecords,
  parseDraftRow,
  type SavedDraft,
} from "./quote-drafts";
import { partitionStale } from "@/server/owner/drafts.server";
import { toHolds } from "./holds";

export const ownerQuoteMap = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<MapRow[]> => {
    await assertOwner(context.supabase);
    const { data, error } = await context.supabase
      .from("quote_service_map")
      .select("service,size,pricing_mode,wave_product_id,label");
    if (error) throw new Error("Could not load the price map");
    return data ?? [];
  });

const line = lineSchema;

/** Opening the review sheet: mints a single-use token for exactly these lines. Sends nothing. */
export const ownerPrepareQuoteSend = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) =>
    z.object({ lines: z.array(line).min(1).max(30), email: z.string().email().max(200) }).parse(d),
  )
  .handler(async ({ context, data }) => {
    await assertOwner(context.supabase);
    // Services on hold are read here, not taken from the browser: no token is
    // minted for a quote that carries one, and none if the list can't be read.
    const held = await context.supabase
      .from("service_holds")
      .select("name, match_words, reason, on_hold, changed_at");
    if (held.error) return { token: null, sendingEnabled: false };
    if (sendBlockers(data.lines, data.email, toHolds(held.data ?? [])).length)
      return { token: null, sendingEnabled: false };
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const hash = await quoteHash(data.lines, data.email);
    const token = await mintSendToken(dbTokenStore(supabaseAdmin), context.userId, hash);
    const host = new URL(getRequest().url).hostname;
    return { token, sendingEnabled: quoteSendingEnabled(process.env["QUOTES_SEND_ENABLED"], host) };
  });

export const ownerListDrafts = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<SavedDraft[]> => {
    await assertOwner(context.supabase);
    const { data, error } = await context.supabase
      .from("quote_drafts")
      .select("inquiry_id,size,lines,updated_at")
      .eq("owner_id", context.userId);
    if (error) throw new Error("Could not load drafts");
    const parsed = (data ?? []).map(parseDraftRow).filter((d): d is SavedDraft => d !== null);
    // Housekeeping when he opens the list: no scheduled job runs for this.
    const { keep, stale } = partitionStale(parsed, Date.now());
    if (stale.length)
      await context.supabase
        .from("quote_drafts")
        .delete()
        .eq("owner_id", context.userId)
        .in("inquiry_id", stale);
    return keep;
  });

/** Saves the whole draft (upsert by owner + inquiry). Row-level security scopes it to the owner. */
export const ownerSaveDraft = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => draftInputSchema.parse(d))
  .handler(async ({ context, data }) => {
    await assertOwner(context.supabase);
    const updatedAt = new Date().toISOString();
    const { error } = await context.supabase.from("quote_drafts").upsert(
      {
        owner_id: context.userId,
        inquiry_id: data.inquiryId,
        size: data.size,
        lines: data.lines,
        updated_at: updatedAt,
      },
      { onConflict: "owner_id,inquiry_id" },
    );
    if (error) throw new Error("Could not save the draft");
    // Prices he typed are kept for good, separately from the draft.
    const records = ownerPriceRecords(data, updatedAt).map((r) => ({
      ...r,
      owner_id: context.userId,
    }));
    if (records.length) {
      const { error: priceError } = await context.supabase
        .from("owner_set_prices")
        .upsert(records, { onConflict: "owner_id,inquiry_id,line_key" });
      if (priceError) throw new Error("Could not save the draft");
    }
    return { updatedAt };
  });
