// THE ONLY place a chasing text to the owner is sent from, and it is imported
// only by nudge-run.server.ts (tests/owner-nudges.test.tsx). It goes to the
// shop's own contact record, never to a customer. Off unless
// OWNER_NUDGES_ENABLED is exactly "true" AND the request is on topeliteauto.com,
// checked before any database or network call. The record is written first: a
// text that cannot be recorded is not sent, and the same text never goes twice.
// One attempt, never retried, never throws.
import type { Nudge } from "@/lib/owner/nudges";
import { ownerNudgesEnabled } from "./nudge-switch.server";

const BASE = "https://services.leadconnectorhq.com";
const CONVERSATIONS_VERSION = "2021-04-15";
/** The shop's messaging number the text is sent from. */
export const NUDGE_SMS_FROM = "+19083410202";
export const NUDGE_SMS_TIMEOUT_MS = 4000;

export type NudgeConfig = {
  flag: string | undefined;
  host: string | null | undefined;
  token: string | undefined;
  /** The shop's own contact record; the text goes to that record's number. */
  contactId: string | undefined;
};

export type NudgeRecords = {
  /** Writes the record before sending. "taken" means this text was recorded before. */
  claim(row: Record<string, unknown>): Promise<"claimed" | "taken" | "error">;
  finish(dedupeKey: string, patch: Record<string, unknown>): Promise<void>;
};

export type NudgeOutcome =
  | { sent: true }
  | {
      sent: false;
      reason: "disabled" | "not_configured" | "already_recorded" | "not_recorded" | "failed";
    };

export async function sendOwnerNudge(
  n: Nudge,
  cfg: NudgeConfig,
  records: NudgeRecords,
): Promise<NudgeOutcome> {
  try {
    // Checked first, before any database or network call.
    if (!ownerNudgesEnabled(cfg.flag, cfg.host)) return { sent: false, reason: "disabled" };
    if (!cfg.token || !cfg.contactId) return { sent: false, reason: "not_configured" };
    const claimed = await records.claim({
      item_key: n.itemKey,
      rule: n.rule,
      dedupe_key: n.dedupeKey,
      about_name: n.about,
      body: n.body,
      status: "sending",
    });
    if (claimed === "taken") return { sent: false, reason: "already_recorded" };
    if (claimed === "error") return { sent: false, reason: "not_recorded" };

    // Exactly one attempt.
    let failure: string | null = null;
    try {
      const res = await fetch(`${BASE}/conversations/messages`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${cfg.token}`,
          Version: CONVERSATIONS_VERSION,
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          type: "SMS",
          contactId: cfg.contactId,
          fromNumber: NUDGE_SMS_FROM,
          message: n.body,
        }),
        signal: AbortSignal.timeout(NUDGE_SMS_TIMEOUT_MS),
      });
      if (!res.ok) {
        failure = `rejected (${res.status})`;
        console.error("[owner-nudge][failed]", res.status, await res.text().catch(() => ""));
      }
    } catch (err) {
      const timedOut =
        err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
      failure = timedOut ? "timed out" : "threw";
      console.error("[owner-nudge][failed]", err);
    }
    await records
      .finish(
        n.dedupeKey,
        failure
          ? { status: "failed", failure }
          : { status: "sent", sent_at: new Date().toISOString() },
      )
      .catch((err) => console.error("[owner-nudge][record-update-failed]", err));
    return failure ? { sent: false, reason: "failed" } : { sent: true };
  } catch (err) {
    console.error("[owner-nudge][failed]", err);
    return { sent: false, reason: "failed" };
  }
}
