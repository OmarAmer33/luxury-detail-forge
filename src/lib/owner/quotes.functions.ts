import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertOwner } from "@/server/owner/guard.server";
import { quoteSendingEnabled } from "@/server/owner/quote-switch.server";
import { dbTokenStore, mintSendToken } from "@/server/owner/quote-token.server";
import { quoteHash, sendBlockers, STATE_TAX_ID, type MapRow } from "./quotes";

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

const line = z.object({
  key: z.string().max(10),
  productId: z.string().max(200).nullable(),
  name: z.string().min(1).max(200),
  quantity: z.number().int().min(1).max(99),
  unitCents: z.number().int().min(0).max(100_000_000).nullable(),
  source: z.enum(["catalog", "owner", "needed"]),
  taxId: z.literal(STATE_TAX_ID).nullable(),
});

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
