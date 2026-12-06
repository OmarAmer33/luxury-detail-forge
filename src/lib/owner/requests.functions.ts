import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertOwner, crmFromEnv } from "@/server/owner/guard.server";
import {
  confirmRequest,
  declineRequest,
  listRequests,
  listToday,
  rescheduleRequest,
} from "@/server/owner/requests.server";
import { clearDraftIfAllowed } from "@/server/owner/drafts.server";
import { listCalendar } from "@/server/owner/calendar.server";
import { validCalendarDate } from "./calendar";

const choice = z.union([
  z.object({ kind: z.literal("hours"), hours: z.number().positive().max(72) }),
  z.object({ kind: z.literal("fullDay") }),
  z.object({ kind: z.literal("twoDays") }),
]);

export const ownerListRequests = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertOwner(context.supabase);
    return listRequests(crmFromEnv());
  });

export const ownerToday = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertOwner(context.supabase);
    return listToday(crmFromEnv());
  });

export const ownerCalendar = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ date: z.string().refine(validCalendarDate) }).parse(d))
  .handler(async ({ context, data }) => {
    await assertOwner(context.supabase);
    return listCalendar(crmFromEnv(), data.date);
  });

export const ownerConfirmRequest = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) =>
    z
      .object({ id: z.string().min(1), startTime: z.string().datetime({ offset: true }), choice })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    await assertOwner(context.supabase);
    return confirmRequest(crmFromEnv(), data);
  });

export const ownerRescheduleRequest = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) =>
    z
      .object({
        id: z.string().min(1),
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        minutes: z.number().int().min(0).max(1439),
        lengthMinutes: z.number().int().min(30).max(4320),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    await assertOwner(context.supabase);
    return rescheduleRequest(crmFromEnv(), data);
  });

export const ownerDeclineRequest = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ id: z.string().min(1) }).parse(d))
  .handler(async ({ context, data }) => {
    await assertOwner(context.supabase);
    await declineRequest(crmFromEnv(), data.id);
    // A started quote for this request goes too, unless it holds a price he typed.
    await clearDraftIfAllowed(context.supabase, context.userId, data.id, "declined");
    return { ok: true };
  });
