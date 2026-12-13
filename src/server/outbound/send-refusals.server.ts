// The reading side of the send allow-list: whether a list is set, and what it
// has refused. Kept apart from the gate file so a screen can ask without
// being able to reach a send. It never returns the list itself.
import { parseAllowlist, type SendListStatus } from "@/lib/messaging/send-allowlist";

export const REFUSALS_SHOWN_DAYS = 14;

/**
 * The test list as the send gate reads it, for saying beforehand whether one
 * number would be held. Server-only; never sent to a browser.
 */
export const sendListForPreview = () => parseAllowlist(process.env["SEND_ALLOWLIST"]);

export function sendListState(): Omit<SendListStatus, "refusals"> {
  const list = parseAllowlist(process.env["SEND_ALLOWLIST"]);
  return {
    on: !!list,
    phones: list?.phones.size ?? 0,
    emails: list?.emails.size ?? 0,
    unreadable: list?.unreadable ?? 0,
  };
}

export async function readSendList(now = Date.now()): Promise<SendListStatus> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const since = new Date(now - REFUSALS_SHOWN_DAYS * 86_400_000).toISOString();
  const { data, error } = await supabaseAdmin
    .from("send_refusals")
    .select("id, kind, channel, destination, reason, first_at, last_at, times")
    .gte("last_at", since)
    .order("last_at", { ascending: false })
    .limit(50)
    .abortSignal(AbortSignal.timeout(4000));
  if (error) throw new Error(`send refusals: ${error.message}`);
  return {
    ...sendListState(),
    refusals: (data ?? []).map((r) => ({
      id: r.id,
      kind: r.kind,
      channel: r.channel === "email" ? "email" : "sms",
      destination: r.destination,
      reason: r.reason,
      firstAt: r.first_at,
      lastAt: r.last_at,
      times: r.times,
    })),
  };
}
