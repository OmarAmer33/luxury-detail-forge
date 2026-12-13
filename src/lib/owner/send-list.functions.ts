import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertOwner } from "@/server/owner/guard.server";
import { readSendList } from "@/server/outbound/send-refusals.server";

/** Whether the test list is on, and the messages it has held back. Read-only. */
export const ownerSendList = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertOwner(context.supabase);
    return readSendList();
  });
