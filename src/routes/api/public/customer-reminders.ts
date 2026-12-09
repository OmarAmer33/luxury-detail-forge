import { createFileRoute } from "@tanstack/react-router";

// Day-before and morning-of reminders. Meant to be called by a scheduled job
// once an hour; nothing schedules it yet. It answers only a caller that knows
// CUSTOMER_REMINDERS_SECRET, returns no customer data, and does nothing at all
// while customer texts are switched off or the host is not the live site.
function sameSecret(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export const Route = createFileRoute("/api/public/customer-reminders")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const secret = process.env["CUSTOMER_REMINDERS_SECRET"];
        const given = request.headers.get("x-reminders-secret") ?? "";
        if (!secret || secret.length < 16 || !sameSecret(given, secret))
          return Response.json({ error: "Not allowed" }, { status: 401 });
        let host: string | null = null;
        try {
          host = new URL(request.url).hostname;
        } catch {
          host = null;
        }
        try {
          const { runReminders } = await import("@/server/messaging/reminders.server");
          const result = await runReminders({
            flag: process.env["CUSTOMER_TEXTS_ENABLED"],
            host,
            token: process.env["GHL_PRIVATE_INTEGRATION_TOKEN"],
          });
          return Response.json(result);
        } catch (err) {
          console.error("[customer-reminders] run failed:", err);
          return Response.json({ error: "Reminder run failed" }, { status: 500 });
        }
      },
    },
  },
});
