import { createFileRoute } from "@tanstack/react-router";

// Whether the shop app can still read Wave, for anyone watching from outside
// (an uptime monitor, or us without signing in). Read-only: it reports the
// stored record and checks nothing itself. It answers 503 unless Wave was read
// successfully and recently, so silence is reported as a problem, not as fine.
// Carries no customer data, no names and no error text: only the step that
// failed and its status code.
export const Route = createFileRoute("/api/public/health")({
  server: {
    handlers: {
      GET: async () => {
        const headers = { "Cache-Control": "no-store" };
        try {
          const { readWaveHealth } = await import("@/server/owner/wave-health.server");
          const { waveHealthState } = await import("@/lib/owner/wave-health");
          const row = await readWaveHealth();
          const state = waveHealthState(row, Date.now());
          // Whether the send allow-list is set on this server: on or off, never its contents.
          const { sendListState } = await import("@/server/outbound/send-refusals.server");
          return Response.json(
            { wave: { state, ...(row ?? {}) }, sendList: sendListState().on ? "on" : "off" },
            { status: state === "ok" ? 200 : 503, headers },
          );
        } catch (err) {
          console.error("[health] could not read the record:", err);
          return Response.json({ wave: { state: "unknown" } }, { status: 503, headers });
        }
      },
    },
  },
});
