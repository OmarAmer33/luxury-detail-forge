import { createFileRoute } from "@tanstack/react-router";

// Where Wave tells this app that a quote was accepted or money arrived.
// It answers only a delivery signed with WAVE_NOTICE_SECRET (checked against
// the raw body, no older than five minutes), returns no customer data, and can
// neither change Wave nor message anyone. Nothing is subscribed at Wave yet:
// until that is done on purpose, nothing real arrives here.
export const Route = createFileRoute("/api/public/wave-notices")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const rawBody = await request.text();
        try {
          const { receiveNotice } = await import("@/server/wave/notices.server");
          const result = await receiveNotice({
            rawBody,
            signature: request.headers.get("x-wave-signature"),
            secret: process.env["WAVE_NOTICE_SECRET"],
          });
          return Response.json(result.body, { status: result.status });
        } catch (err) {
          console.error("[wave-notice] failed:", err);
          return Response.json({ error: "Failed" }, { status: 500 });
        }
      },
    },
  },
});
