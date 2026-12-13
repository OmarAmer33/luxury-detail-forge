import { createFileRoute } from "@tanstack/react-router";

// The one scheduled run: customer reminders and the texts that chase the owner
// about things he has not seen. A database timer calls it every 15 minutes.
// It answers only a caller that sends the right secret (run-secret.server.ts:
// SCHEDULED_RUN_SECRET if set, otherwise the one kept in the database),
// returns counts and never customer data, and each job inside it does nothing
// while its own switch is off or the host is not the live site.
export const Route = createFileRoute("/api/public/scheduled-run")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { checkRunSecret } = await import("@/server/schedule/run-secret.server");
        const allowed = await checkRunSecret(
          request.headers.get("x-run-secret") ?? "",
          process.env["SCHEDULED_RUN_SECRET"],
        );
        // Our own fault, not the caller's: said differently so a timer that
        // stops working can be told apart from one with the wrong secret.
        if (allowed === "unreadable") return Response.json({ error: "Not ready" }, { status: 503 });
        if (allowed !== "ok") return Response.json({ error: "Not allowed" }, { status: 401 });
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
