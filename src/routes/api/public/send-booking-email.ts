import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import {
  dateTimeIssues,
  appointmentTitle,
  CALENDAR_BLOCK_MINUTES,
  MIN_NOTICE_MINUTES,
  SERVER_GRACE_MINUTES,
  shopIso,
  slotMinutes,
} from "@/lib/booking-rules";
import { notCustomer } from "@/lib/owner/not-customers";
import { isClosedDate } from "@/lib/closed-dates";

const schema = z
  .object({
    name: z.string().trim().min(2).max(100),
    phone: z.string().trim().min(7).max(30),
    email: z.string().trim().email().max(255),
    vehicle: z.string().trim().min(2).max(120),
    condition: z.string().min(1).max(50),
    service: z.string().min(1).max(100),
    date: z.string().max(20).default(""),
    time: z.string().max(20).default(""),
    hearAbout: z.string().max(50).optional().default(""),
    notes: z.string().max(1000).optional().default(""),
    _hp_url_check: z.string().optional().default(""),
    gclid: z.string().max(200).optional().default(""),
    marketingConsent: z.boolean().optional().default(false),
    transactionalConsent: z.boolean().optional().default(false),
  })
  .superRefine((data, ctx) => {
    // Same date/time rules as the /book form (shared module).
    // Server allows slightly less notice than the form offers (grace for slow fills).
    for (const issue of dateTimeIssues(
      data.date,
      data.time,
      new Date(),
      MIN_NOTICE_MINUTES - SERVER_GRACE_MINUTES,
    )) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: [issue.path], message: issue.message });
    }
  });

function escapeHtml(s: string) {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// ---- GoHighLevel CRM sync -------------------------------------------------
const GHL_BASE_URL = "https://services.leadconnectorhq.com";
const GHL_API_VERSION = "2021-07-28";
const GHL_LOCATION_ID = "JSUxqKsmjxVTSBVYfxDc";
const GHL_BOOKING_TAG = "website-booking";
const GHL_CONFLICT_TAG = "booking-conflict";
// Calendar id: character 16 is a lowercase i ("...DoZIiMR7j"). The look-alike
// lowercase-L spelling ("...DoZIlMR7j") does not exist. The free-slots
// endpoint returns 404 for it, but the appointment endpoint returns a 400
// "Calendar is inactive", which is misleading, and because it's a 400 the
// bypass retry below fires pointlessly against an id that will never exist.
// Copy this id from a request or text, never retype it from a screenshot.
const GHL_CALENDAR_ID = "kvdrEOu2P9nDoZIiMR7j";
/**
 * Team member for the bypass retry ONLY. Observed in a live appointment response
 * on 18 Oct 2026. The first attempt omits it so the CRM resolves the calendar's
 * team member itself (keeps working if the calendar is reassigned). With the
 * bypass flags on, the CRM demands an assignedUserId (422). If the calendar's
 * team member changes, this goes stale and the retry fails again with that 422.
 */
const GHL_ASSIGNED_USER_ID = "G6ttznE3iWPWGtSzIDID";
/** Skip a further CRM call when less than this much budget remains. */
const GHL_MIN_CALL_MS = 1500;

type BookingData = {
  name: string;
  email: string;
  phone: string;
  vehicle: string;
  service: string;
  date: string;
  time: string;
  marketingConsent: boolean;
  transactionalConsent: boolean;
};

// Single place to correct the CRM custom-field mapping.
const GHL_CUSTOM_FIELDS: { key: string; value: (d: BookingData) => string }[] = [
  { key: "vehicle", value: (d) => d.vehicle },
  { key: "service_requested", value: (d) => d.service },
  { key: "requested_date", value: (d) => formatLongDate(d.date) },
  { key: "requested_time", value: (d) => d.time },
  { key: "transactional_consent", value: (d) => (d.transactionalConsent ? "Yes" : "No") },
  { key: "marketing_consent", value: (d) => (d.marketingConsent ? "Yes" : "No") },
];

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

// "2026-10-16" -> "Friday, October 16". Built from parts (UTC math) so it
// never shifts a day due to local-time parsing.
function formatLongDate(s: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s ?? "");
  if (!m) return "";
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const day = Number(m[3]);
  if (mo < 1 || mo > 12 || day < 1 || day > 31) return "";
  const wd = new Date(Date.UTC(y, mo - 1, day)).getUTCDay();
  return `${WEEKDAYS[wd]}, ${MONTHS[mo - 1]} ${day}`;
}

function toE164(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith("1")) return `+${digits}`;
  return phone;
}

function buildGhlUpsertBody(d: BookingData) {
  const name = d.name.trim();
  const ws = /\s+/.exec(name);
  const firstName = ws ? name.slice(0, ws.index) : name;
  const lastName = ws ? name.slice(ws.index + ws[0].length) : "";
  return {
    locationId: GHL_LOCATION_ID,
    firstName,
    ...(lastName ? { lastName } : {}),
    email: d.email,
    phone: toE164(d.phone),
    source: "Website booking form",
    customFields: GHL_CUSTOM_FIELDS.map((f) => ({ key: f.key, field_value: f.value(d) })),
  };
}

export const Route = createFileRoute("/api/public/send-booking-email")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        let body: unknown;
        try {
          body = await request.json();
        } catch {
          return Response.json({ success: false, error: "Invalid JSON" }, { status: 400 });
        }

        const parsed = schema.safeParse(body);
        if (!parsed.success) {
          return Response.json({ success: false, error: "Invalid submission" }, { status: 400 });
        }
        const d = parsed.data;

        // Honeypot — silently succeed without sending
        if (d._hp_url_check && d._hp_url_check.length > 0) {
          return Response.json({ success: true });
        }

        // Closed days (holidays) come from the shop's editable list. Checked
        // before anything is saved, so a closed day is never requested.
        {
          const { loadClosedDates } = await import("@/server/booking/closed-dates.server");
          if (isClosedDate(d.date, await loadClosedDates())) {
            return Response.json({ success: false, error: "Invalid submission" }, { status: 400 });
          }
        }

        // Persistence is the point of no return; downstream work is best-effort.
        const bookingId = crypto.randomUUID();
        try {
          const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
          const { error } = await supabaseAdmin.from("booking_submissions").insert({
            id: bookingId,
            name: d.name,
            phone: d.phone,
            email: d.email,
            vehicle: d.vehicle,
            condition: d.condition,
            service: d.service,
            preferred_date: d.date,
            preferred_time: d.time,
            hear_about: d.hearAbout || null,
            notes: d.notes || null,
            gclid: d.gclid || null,
            source: d.gclid ? "google-ads" : null,
            marketing_consent: d.marketingConsent,
            transactional_consent: d.transactionalConsent,
          });
          if (error) {
            console.error("booking_submissions insert failed:", error.message);
            return Response.json(
              { success: false, error: "Unable to save booking" },
              { status: 500 },
            );
          }
        } catch (err) {
          console.error("booking_submissions insert threw:", err);
          return Response.json(
            { success: false, error: "Unable to save booking" },
            { status: 500 },
          );
        }

        let crmSynced = false;
        let emailSent = false;
        // Why each step fell short, stored on the booking row afterwards.
        let crmFailure: string | null = "not attempted";
        let emailFailure: string | null = null;
        let slotConflict = false;
        // The customer's contact record, once the CRM has one. Only used to
        // address the "we got your request" text below.
        let customerContactId: string | undefined;
        // The number on that record as the CRM reported it when saving it.
        let customerContactPhone: string | undefined;

        // Text to the shop's own phone (never a customer). Started now so it
        // runs alongside the CRM and email work instead of after it; it has its
        // own 4s cap, its own error handling, and never rejects.
        const ownerSms: Promise<{ sent: boolean; failure: string | null }> = (async () => {
          const { sendOwnerBookingSms } = await import("@/server/booking/owner-sms.server");
          let host: string | null = null;
          try {
            host = new URL(request.url).hostname;
          } catch {
            host = null;
          }
          return sendOwnerBookingSms(d, {
            flag: process.env.OWNER_BOOKING_SMS_ENABLED,
            host,
            token: process.env.GHL_PRIVATE_INTEGRATION_TOKEN,
            contactId: process.env.OWNER_SMS_CONTACT_ID,
            number: process.env.OWNER_SMS_NUMBER,
          });
        })().catch((err) => {
          console.error("[booking][owner-sms-failed]", err);
          return { sent: false, failure: "threw" };
        });

        // GoHighLevel contact sync. Best-effort after persistence:
        // every error is logged and swallowed; the response and email are
        // unaffected whether the CRM succeeds, fails, or hangs. Each fetch
        // is capped at 4s and the whole block at a 10s budget, so the Resend
        // send always starts within 10 seconds even if the CRM is slow.
        try {
          const ghlToken = process.env.GHL_PRIVATE_INTEGRATION_TOKEN;
          if (!ghlToken) {
            console.error("GHL sync skipped: GHL_PRIVATE_INTEGRATION_TOKEN not set");
            crmFailure = "CRM token not configured";
          } else {
            const ghlDeadline = Date.now() + 10000;
            const budgetLeft = () => ghlDeadline - Date.now();
            const isTimeout = (err: unknown) =>
              err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
            const headers = {
              Authorization: `Bearer ${ghlToken}`,
              Version: GHL_API_VERSION,
              "Content-Type": "application/json",
              Accept: "application/json",
            };
            // Single fetch helper so every GHL call honours both the 4s
            // per-call cap and the shared 8s block budget.
            const ghlFetch = (url: string, init: RequestInit) => {
              const left = budgetLeft();
              if (left <= 0) throw new Error("GHL budget exceeded");
              return fetch(url, { ...init, signal: AbortSignal.timeout(Math.min(4000, left)) });
            };

            let contactId: string | undefined;
            try {
              const upsertRes = await ghlFetch(`${GHL_BASE_URL}/contacts/upsert`, {
                method: "POST",
                headers,
                body: JSON.stringify(buildGhlUpsertBody(d)),
              });
              const upsertJson = (await upsertRes.json().catch(() => null)) as {
                contact?: { id?: string; phone?: unknown };
              } | null;
              contactId = upsertJson?.contact?.id;
              const savedPhone = upsertJson?.contact?.phone;
              if (upsertRes.ok && typeof savedPhone === "string" && savedPhone)
                customerContactPhone = savedPhone;
              if (!upsertRes.ok || !contactId) {
                console.error("GHL upsert failed:", upsertRes.status, JSON.stringify(upsertJson));
                contactId = undefined;
                crmFailure = `contact upsert failed (${upsertRes.status})`;
              }
            } catch (err) {
              contactId = undefined;
              console.error(isTimeout(err) ? "GHL upsert timed out:" : "GHL upsert threw:", err);
              crmFailure = isTimeout(err) ? "contact upsert timed out" : "contact upsert threw";
            }

            customerContactId = contactId;
            if (contactId) {
              if (budgetLeft() <= 0) {
                console.error("GHL budget exceeded; skipping tag calls");
                crmFailure = "appointment skipped: time budget used up";
              } else {
                const tagBody = JSON.stringify({ tags: [GHL_BOOKING_TAG] });
                try {
                  await ghlFetch(`${GHL_BASE_URL}/contacts/${contactId}/tags`, {
                    method: "DELETE",
                    headers,
                    body: tagBody,
                  });
                } catch (err) {
                  // Expected to no-op for first-time contacts; timeouts are
                  // still logged so they show up in the logs, not silently.
                  if (isTimeout(err)) console.error("GHL tag cleanup timed out:", err);
                }
                try {
                  const addRes = await ghlFetch(`${GHL_BASE_URL}/contacts/${contactId}/tags`, {
                    method: "POST",
                    headers,
                    body: tagBody,
                  });
                  if (!addRes.ok) {
                    console.error(
                      "GHL tag add failed:",
                      addRes.status,
                      await addRes.text().catch(() => ""),
                    );
                  }
                } catch (err) {
                  console.error(
                    isTimeout(err) ? "GHL tag add timed out:" : "GHL tag add threw:",
                    err,
                  );
                }

                // ---- Calendar appointment (unconfirmed request) ----------
                // status "new", set explicitly: the shop confirms later. This write
                // is NOT silent. toNotify:false does not stop the CRM's own
                // messages: read on 19 Dec, every website request was followed
                // within seconds by a CRM email to the customer ("We got your
                // request"), and the site's own email goes to the shop, not to
                // the customer. Retry with slot
                // validation bypassed only on a 4xx rejection (not 401/403/404,
                // not timeouts/5xx — a timed-out call may already have created it).
                // Learned live: with the bypass flags on, the CRM demands an
                // assignedUserId that the normal path resolves from the calendar
                // itself; the retry therefore sends GHL_ASSIGNED_USER_ID explicitly.
                const startMin = slotMinutes(d.time);
                if (Number.isNaN(startMin)) {
                  console.error("GHL appointment skipped: unparseable time", d.time);
                  crmFailure = "appointment skipped: unparseable time";
                } else if (budgetLeft() < GHL_MIN_CALL_MS) {
                  console.error("GHL appointment skipped: budget");
                  crmFailure = "appointment skipped: time budget used up";
                } else {
                  const apptBody = {
                    calendarId: GHL_CALENDAR_ID,
                    locationId: GHL_LOCATION_ID,
                    contactId,
                    startTime: shopIso(d.date, startMin),
                    endTime: shopIso(d.date, startMin + CALENDAR_BLOCK_MINUTES),
                    title: appointmentTitle(d.service, d.name),
                    appointmentStatus: "new",
                    toNotify: false,
                  };
                  const apptUrl = `${GHL_BASE_URL}/calendars/events/appointments`;
                  let retry = false;
                  try {
                    const res = await ghlFetch(apptUrl, {
                      method: "POST",
                      headers,
                      body: JSON.stringify(apptBody),
                    });
                    crmSynced = res.ok;
                    if (!res.ok) {
                      crmFailure = `appointment rejected (${res.status})`;
                      const txt = await res.text().catch(() => "");
                      if (res.status === 401 || res.status === 403) {
                        console.error("GHL appointment auth/scope error:", res.status, txt);
                      } else if (res.status === 404) {
                        // Bypass flags can't fix a missing path or calendar.
                        console.error(
                          "GHL appointment not found (path/calendar):",
                          res.status,
                          txt,
                        );
                      } else if (res.status >= 400 && res.status < 500) {
                        console.error(
                          "GHL appointment rejected, retrying with bypass:",
                          res.status,
                          txt,
                        );
                        retry = true;
                      } else {
                        console.error("GHL appointment failed:", res.status, txt);
                      }
                    }
                  } catch (err) {
                    console.error(
                      isTimeout(err) ? "GHL appointment timed out:" : "GHL appointment threw:",
                      err,
                    );
                    crmFailure = isTimeout(err) ? "appointment timed out" : "appointment threw";
                  }

                  if (retry) {
                    if (budgetLeft() < GHL_MIN_CALL_MS) {
                      console.error("GHL appointment retry skipped: budget");
                      crmFailure = "appointment retry skipped: time budget used up";
                    } else {
                      let created = false;
                      try {
                        const res = await ghlFetch(apptUrl, {
                          method: "POST",
                          headers,
                          body: JSON.stringify({
                            ...apptBody,
                            assignedUserId: GHL_ASSIGNED_USER_ID,
                            ignoreFreeSlotValidation: true,
                            ignoreDateRange: true,
                          }),
                        });
                        created = res.ok;
                        crmSynced = created;
                        slotConflict = created;
                        if (!res.ok) {
                          crmFailure = `appointment retry rejected (${res.status})`;
                          console.error(
                            "GHL appointment retry failed:",
                            res.status,
                            await res.text().catch(() => ""),
                          );
                        }
                      } catch (err) {
                        console.error(
                          isTimeout(err)
                            ? "GHL appointment retry timed out:"
                            : "GHL appointment retry threw:",
                          err,
                        );
                        crmFailure = isTimeout(err)
                          ? "appointment retry timed out"
                          : "appointment retry threw";
                      }
                      if (created) {
                        if (budgetLeft() < GHL_MIN_CALL_MS) {
                          console.error("GHL conflict tag skipped: budget");
                        } else {
                          try {
                            const res = await ghlFetch(
                              `${GHL_BASE_URL}/contacts/${contactId}/tags`,
                              {
                                method: "POST",
                                headers,
                                body: JSON.stringify({ tags: [GHL_CONFLICT_TAG] }),
                              },
                            );
                            if (!res.ok)
                              console.error(
                                "GHL conflict tag failed:",
                                res.status,
                                await res.text().catch(() => ""),
                              );
                          } catch (err) {
                            console.error(
                              isTimeout(err)
                                ? "GHL conflict tag timed out:"
                                : "GHL conflict tag threw:",
                              err,
                            );
                          }
                        }
                      }
                    }
                  }
                }
              }
            }
          }
        } catch (err) {
          console.error("GHL sync threw:", err);
          if (!crmSynced) crmFailure = "CRM sync threw";
        }
        if (crmSynced) crmFailure = null;

        // "We got your request" text to the customer. Off unless switched on
        // and on the live site; only for customers who ticked the booking-texts
        // box. Started here so it runs alongside the email; it has its own caps,
        // its own error handling, never rejects, and cannot change the response.
        const customerText: Promise<{ sent: boolean; reason?: string }> = (async () => {
          const { sendCustomerText } = await import("@/server/messaging/customer-sms.server");
          const { customerMessage, whenFromForm } =
            await import("@/lib/messaging/customer-messages");
          let host: string | null = null;
          try {
            host = new URL(request.url).hostname;
          } catch {
            host = null;
          }
          return sendCustomerText({
            kind: "received",
            dedupeKey: `received:${bookingId}`,
            contactId: customerContactId,
            recipientName: d.name,
            recipientPhone: d.phone,
            // Already known, so the send gate asks nobody: the number the CRM
            // saved for this contact, or what the customer typed if it gave none.
            knownNumber: customerContactPhone ?? d.phone,
            body: customerMessage("received", {
              name: d.name,
              service: d.service,
              vehicle: d.vehicle,
              when: whenFromForm(d.date, d.time),
            }),
            consent: d.transactionalConsent === true,
            sentBy: null,
            flag: process.env.CUSTOMER_TEXTS_ENABLED,
            host,
            token: process.env.GHL_PRIVATE_INTEGRATION_TOKEN,
          });
        })().catch((err) => {
          console.error("[booking][customer-text-failed]", err);
          return { sent: false, reason: "failed" };
        });

        try {
          if (notCustomer(d)) throw new Error("held back: not a customer");
          const apiKey = process.env.RESEND_API_KEY;
          if (!apiKey) throw new Error("Email service not configured");

          const subject = `New booking request — ${d.service} — ${d.name}`;

          const textBody = [
            `New booking request from topeliteauto.com`,
            ``,
            `Name:       ${d.name}`,
            `Phone:      ${d.phone}`,
            `Email:      ${d.email}`,
            `Vehicle:    ${d.vehicle}`,
            `Condition:  ${d.condition}`,
            `Service:    ${d.service}`,
            `Date:       ${d.date}`,
            `Time:       ${d.time}`,
            `Heard via:  ${d.hearAbout || "—"}`,
            ``,
            `Notes:`,
            d.notes || "—",
          ].join("\n");

          const rows: [string, string][] = [
            ["Name", d.name],
            ["Phone", d.phone],
            ["Email", d.email],
            ["Vehicle", d.vehicle],
            ["Condition", d.condition],
            ["Service", d.service],
            ["Date", d.date],
            ["Time", d.time],
            ["Heard via", d.hearAbout || "—"],
          ];

          const htmlBody = `<!doctype html>
<html><body style="font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#0a0a0a;background:#ffffff;padding:24px;">
  <h2 style="margin:0 0 16px;font-size:20px;">New booking request</h2>
  <p style="margin:0 0 20px;color:#555;font-size:14px;">From the topeliteauto.com booking form.</p>
  <table cellpadding="8" cellspacing="0" style="border-collapse:collapse;font-size:14px;">
    ${rows
      .map(
        ([k, v]) =>
          `<tr><td style="border-bottom:1px solid #eee;font-weight:600;color:#555;">${escapeHtml(k)}</td><td style="border-bottom:1px solid #eee;">${escapeHtml(v)}</td></tr>`,
      )
      .join("")}
  </table>
  <h3 style="margin:24px 0 8px;font-size:14px;">Notes</h3>
  <p style="margin:0;white-space:pre-wrap;font-size:14px;">${escapeHtml(d.notes || "—")}</p>
</body></html>`;

          // Leaves through the send gate, like every text and email.
          const { isRefused, sendEmail } = await import("@/server/outbound/send-gate.server");
          const res = await sendEmail({
            kind: "booking_shop_email",
            apiKey,
            timeoutMs: 4000,
            ref: bookingId,
            payload: {
              from: "Top Elite Auto <bookings@mail.topeliteauto.com>",
              to: ["topeliteauto01@gmail.com"],
              reply_to: d.email,
              subject,
              text: textBody,
              html: htmlBody,
            },
          });
          if (isRefused(res)) throw new Error(`held back: ${res.reason}`);

          if (!res.ok) {
            const errorBody = await res.text();
            throw new Error(`Resend error ${res.status}: ${errorBody}`);
          }

          emailSent = true;
        } catch (err) {
          console.error("[booking][email-failed]", { bookingId, email: d.email, error: err });
          emailFailure = (err instanceof Error ? err.message : "unknown error").slice(0, 300);
        }

        // Started before the CRM block; by now it has had the whole CRM and
        // email time to finish, and its own cap bounds any remaining wait.
        const sms = await ownerSms;
        const derrickSmsSent = sms.sent;
        const customerTextOutcome = await customerText;
        const customerTextSent = customerTextOutcome.sent;

        // Record what actually happened on the booking row. Best-effort: a
        // failure here is logged and the row simply stays "not recorded".
        try {
          const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
          const { error } = await supabaseAdmin
            .from("booking_submissions")
            .update({
              crm_synced: crmSynced,
              crm_failure: crmFailure,
              email_sent: emailSent,
              email_failure: emailFailure,
              owner_sms_sent: derrickSmsSent,
              owner_sms_failure: sms.failure,
              // Why the customer's text did not go, so "switched off", "no consent"
              // and "held back" are never mistaken for a failure later.
              customer_text_sent: customerTextSent,
              customer_text_failure: customerTextSent
                ? null
                : (customerTextOutcome.reason ?? "failed"),
              slot_conflict: slotConflict,
              delivery_recorded_at: new Date().toISOString(),
            })
            .eq("id", bookingId)
            .abortSignal(AbortSignal.timeout(3000));
          if (error) console.error("[booking][outcome-not-recorded]", bookingId, error.message);
        } catch (err) {
          console.error("[booking][outcome-not-recorded]", bookingId, err);
        }

        return Response.json({
          success: true,
          emailSent,
          crmSynced,
          derrickSmsSent,
          customerTextSent,
        });
      },
    },
  },
});
