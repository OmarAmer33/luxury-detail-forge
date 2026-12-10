import { createFileRoute } from "@tanstack/react-router";

// The one scheduled run: customer reminders and the texts that chase the owner
// about things he has not seen. Meant to be called every 15 minutes; nothing
// schedules it yet. It answers only a caller that knows SCHEDULED_RUN_SECRET,
// returns counts and never customer data, and each job inside it does nothing
// while its own switch is off or the host is not the live site.
function sameSecret(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export const Route = createFileRoute("/api/public/scheduled-run")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const secret = process.env["SCHEDULED_RUN_SECRET"];
        const given = request.headers.get("x-run-secret") ?? "";
        if (!secret || secret.length < 16 || !sameSecret(given, secret))
          return Response.json({ error: "Not allowed" }, { status: 401 });
        let host: string | null = null;
        try {
          host = new URL(request.url).hostname;
        } catch {
          host = null;
        }
        try {
          const { dashboardToken } = await import("@/server/owner/crm-token.server");
          const { runScheduled } = await import("@/server/schedule/scheduled-run.server");
          const result = await runScheduled({
            host,
            token: dashboardToken(),
            customerTextsFlag: process.env["CUSTOMER_TEXTS_ENABLED"],
            nudgesFlag: process.env["OWNER_NUDGES_ENABLED"],
            ownerContactId: process.env["OWNER_SMS_CONTACT_ID"],
          });
          return Response.json(result);
        } catch (err) {
          console.error("[scheduled-run] run failed:", err);
          return Response.json({ error: "Scheduled run failed" }, { status: 500 });
        }
      },
    },
  },
});
