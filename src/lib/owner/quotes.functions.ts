import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertOwner } from "@/server/owner/guard.server";
import { quoteSendingEnabled } from "@/server/owner/quote-switch.server";
import { dbTokenStore, mintSendToken } from "@/server/owner/quote-token.server";
import { quoteHash, sendBlockers, type MapRow } from "./quotes";
import { draftInputSchema, lineSchema, parseDraftRow, type SavedDraft } from "./quote-drafts";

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
    if (sendBlockers(data.lines, data.email).length) return { token: null, sendingEnabled: false };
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
    return (data ?? []).map(parseDraftRow).filter((d): d is SavedDraft => d !== null);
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
    return { updatedAt };
  });
