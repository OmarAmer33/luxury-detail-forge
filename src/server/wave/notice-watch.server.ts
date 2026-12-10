// Notices can stop without failing: Wave suspends them after ten failed
// deliveries and says nothing. So about once an hour, while notices are
// switched on, the scheduled run reads Wave for its newest payment. Today
// compares that with the last notice received: a payment Wave has that this
// app was never told about means the notices have gone quiet.
// Read-only. Does nothing at all while notices are not switched on.
const EVERY_MS = 55 * 60_000;

export type NoticeWatch =
  | { on: false }
  | { on: true; read: false }
  | { on: true; read: true; latestWavePaymentAt: string | null };

export async function watchNotices(now = Date.now()): Promise<NoticeWatch> {
  const { loadSettings } = await import("@/server/owner/jobs.server");
  const settings = await loadSettings();
  if (!settings.noticesExpectedSince) return { on: false };
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data } = await supabaseAdmin
    .from("scheduled_runs")
    .select("started_at")
    .eq("summary->notices->>read", "true")
    .order("started_at", { ascending: false })
    .limit(1)
    .abortSignal(AbortSignal.timeout(3000));
  const last = data?.[0]?.started_at;
  if (last && now - Date.parse(last) < EVERY_MS) return { on: true, read: false };
  const { loadWaveBooks } = await import("@/server/owner/wave.server");
  const { payments } = await loadWaveBooks();
  const newest = payments.reduce<number | null>((max, p) => {
    const t = Date.parse(p.at);
    return Number.isFinite(t) && (max === null || t > max) ? t : max;
  }, null);
  return {
    on: true,
    read: true,
    latestWavePaymentAt: newest === null ? null : new Date(newest).toISOString(),
  };
}
