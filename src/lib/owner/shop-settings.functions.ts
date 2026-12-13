// The shop's own settings and the website's quote requests, for the signed-in
// owner. Reads run as him (row-level security); nothing here sends anything.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertOwner } from "@/server/owner/guard.server";
import { toClosedDates, type ClosedDate } from "@/lib/closed-dates";
import { toHolds, type ServiceHold } from "./holds";
import { toStatedPrices, type StatedPrice } from "./price-options";
import { customersOnly } from "./not-customers";
import type { Inquiry } from "./quotes";

export type ShopSettings = { holds: ServiceHold[]; closed: ClosedDate[]; prices: StatedPrice[] };

export const ownerShopSettings = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<ShopSettings> => {
    await assertOwner(context.supabase);
    const [holds, closed, prices] = await Promise.all([
      context.supabase
        .from("service_holds")
        .select("name, match_words, reason, on_hold, changed_at"),
      context.supabase.from("closed_dates").select("closed_on, every_year, reason"),
      context.supabase
        .from("stated_prices")
        .select("label, applies_to, size, unit_cents, stated_on"),
    ]);
    if (holds.error || closed.error || prices.error)
      throw new Error("Could not load the shop settings");
    return {
      holds: toHolds(holds.data ?? []),
      closed: toClosedDates(closed.data ?? []),
      prices: toStatedPrices(prices.data ?? []),
    };
  });

export const ownerSetServiceHold = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) =>
    z.object({ name: z.string().min(1).max(120), onHold: z.boolean() }).parse(d),
  )
  .handler(async ({ context, data }) => {
    await assertOwner(context.supabase);
    const { data: rows, error } = await context.supabase
      .from("service_holds")
      .update({ on_hold: data.onHold, changed_at: new Date().toISOString() })
      .eq("name", data.name)
      .select("name");
    if (error || !rows?.length) throw new Error("Could not change that service");
    return { ok: true };
  });

const dateInput = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const ownerAddClosedDay = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) =>
    z
      .object({ date: dateInput, everyYear: z.boolean(), reason: z.string().trim().max(80) })
      .refine((v) => !Number.isNaN(Date.parse(`${v.date}T12:00:00Z`)))
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    await assertOwner(context.supabase);
    const { error } = await context.supabase
      .from("closed_dates")
      .upsert(
        { closed_on: data.date, every_year: data.everyYear, reason: data.reason },
        { onConflict: "closed_on", ignoreDuplicates: true },
      );
    if (error) throw new Error("Could not add that day");
    return { ok: true };
  });

export const ownerRemoveClosedDay = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ date: dateInput }).parse(d))
  .handler(async ({ context, data }) => {
    await assertOwner(context.supabase);
    const { data: rows, error } = await context.supabase
      .from("closed_dates")
      .delete()
      .eq("closed_on", data.date)
      .select("closed_on");
    if (error || !rows?.length) throw new Error("Could not remove that day");
    return { ok: true };
  });

/** How far back a website quote request stays listed, the same as Requests. */
const QUOTE_REQUEST_BACK_DAYS = 90;

/** Website requests for a quote that he hasn't put away yet, newest first. */
export const ownerQuoteRequests = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<Inquiry[]> => {
    await assertOwner(context.supabase);
    const { data, error } = await context.supabase
      .from("booking_submissions")
      .select("id, created_at, name, phone, email, vehicle, service")
      .eq("kind", "quote")
      .eq("status", "new")
      .gte("created_at", new Date(Date.now() - QUOTE_REQUEST_BACK_DAYS * 86_400_000).toISOString())
      .order("created_at", { ascending: false })
      .limit(100);
    if (error) throw new Error("Could not load quote requests");
    return customersOnly(data ?? []).map((r) => ({
      id: r.id,
      name: r.name,
      email: r.email,
      phone: r.phone,
      service: r.service,
      vehicle: r.vehicle,
      receivedAt: r.created_at,
      source: "website" as const,
    }));
  });

/**
 * He is done with a website quote request: it leaves his list. The row is
 * kept (status "closed"), nothing is deleted and nothing is sent. Owners have
 * read-only access to these rows, so the one status change is made here after
 * the owner check, and only ever on a quote request.
 */
export const ownerCloseQuoteRequest = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ context, data }) => {
    await assertOwner(context.supabase);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: rows, error } = await supabaseAdmin
      .from("booking_submissions")
      .update({
        status: "closed",
        status_updated_at: new Date().toISOString(),
        status_updated_by: context.userId,
      })
      .eq("id", data.id)
      .eq("kind", "quote")
      .eq("status", "new")
      .select("id");
    if (error) throw new Error("Could not put that request away");
    return { closed: (rows?.length ?? 0) > 0 };
  });
