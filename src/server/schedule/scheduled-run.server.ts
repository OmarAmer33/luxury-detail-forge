// One scheduled run: customer reminders and texts to the owner, each behind
// its own switch, each in its own try/catch so one failing never stops the
// other. Every run is logged, switched on or not, so a missed run shows as a
// gap instead of passing silently. Called only by its endpoint.
import { missedGapMinutes } from "@/lib/owner/watch";
import { runReminders, type ReminderRun } from "@/server/messaging/reminders.server";
import { runNudges, type NudgeRun } from "@/server/nudges/nudge-run.server";
import { watchNotices, type NoticeWatch } from "@/server/wave/notice-watch.server";
import { checkWaveHealth, type WaveCheck } from "@/server/owner/wave-health.server";

const DAY = 86_400_000;
/** Wave is read at most this often: accepted quotes are a daily matter. */
export const WAVE_EVERY_MS = 55 * 60_000;
const KEEP_RUNS_MS = 30 * DAY;

export type RunEnv = {
  host: string | null;
  token: string | undefined;
  customerTextsFlag: string | undefined;
  nudgesFlag: string | undefined;
  ownerContactId: string | undefined;
};

export type RunLog = {
  previous(): Promise<{ startedAt: number } | null>;
  lastWaveRead(): Promise<number | null>;
  start(row: { started_at: string; gap_minutes: number | null }): Promise<string | null>;
  finish(id: string, summary: Record<string, unknown>): Promise<void>;
  prune(before: string): Promise<void>;
};

export type ScheduledResult = {
  /** False when the run could not be written to the log. The work was still done. */
  logged: boolean;
  /** Minutes since the previous run when one or more were missed; otherwise null. */
  missedMinutes: number | null;
  reminders: ReminderRun | { error: true };
  nudges: NudgeRun | { error: true };
  /** Whether Wave's payment notices are still arriving. Off until they are switched on. */
  notices: NoticeWatch | { error: true };
  /** Whether Wave still answers. Checked about hourly so a dead link is noticed with nobody signed in. */
  wave: WaveCheck | { error: true };
};

async function defaultLog(): Promise<RunLog> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const cap = () => AbortSignal.timeout(3000);
  return {
    async previous() {
      const { data } = await supabaseAdmin
        .from("scheduled_runs")
        .select("started_at")
        .order("started_at", { ascending: false })
        .limit(1)
        .abortSignal(cap());
      const at = data?.[0]?.started_at;
      return at ? { startedAt: Date.parse(at) } : null;
    },
    async lastWaveRead() {
      const { data } = await supabaseAdmin
        .from("scheduled_runs")
        .select("started_at")
        .eq("summary->nudges->>waveRead", "true")
        .order("started_at", { ascending: false })
        .limit(1)
        .abortSignal(cap());
      const at = data?.[0]?.started_at;
      return at ? Date.parse(at) : null;
    },
    async start(row) {
      const { data, error } = await supabaseAdmin
        .from("scheduled_runs")
        .insert(row)
        .select("id")
        .abortSignal(cap())
        .single();
      if (error) console.error("[scheduled-run][log-failed]", error.message);
      return data?.id ?? null;
    },
    async finish(id, summary) {
      const { error } = await supabaseAdmin
        .from("scheduled_runs")
        .update({ finished_at: new Date().toISOString(), summary: summary as never })
        .eq("id", id)
        .abortSignal(cap());
      if (error) console.error("[scheduled-run][log-finish-failed]", error.message);
    },
    async prune(before) {
      await supabaseAdmin
        .from("scheduled_runs")
        .delete()
        .lt("started_at", before)
        .abortSignal(cap());
    },
  };
}

export async function runScheduled(
  env: RunEnv,
  now = Date.now(),
  deps: {
    log?: RunLog;
    reminders?: typeof runReminders;
    nudges?: typeof runNudges;
    notices?: typeof watchNotices;
    wave?: typeof checkWaveHealth;
  } = {},
): Promise<ScheduledResult> {
  let log: RunLog | null = null;
  let id: string | null = null;
  let missedMinutes: number | null = null;
  let lastWave: number | null = null;
  try {
    log = deps.log ?? (await defaultLog());
    const previous = await log.previous();
    missedMinutes = missedGapMinutes(previous?.startedAt ?? null, now);
    lastWave = await log.lastWaveRead();
    id = await log.start({ started_at: new Date(now).toISOString(), gap_minutes: missedMinutes });
  } catch (err) {
    console.error("[scheduled-run][log-failed]", err);
  }

  let reminders: ScheduledResult["reminders"];
  try {
    reminders = await (deps.reminders ?? runReminders)(
      { flag: env.customerTextsFlag, host: env.host, token: env.token },
      now,
    );
  } catch (err) {
    console.error("[scheduled-run][reminders-failed]", err);
    reminders = { error: true };
  }

  let nudges: ScheduledResult["nudges"];
  try {
    const waveDue = lastWave === null || now - lastWave >= WAVE_EVERY_MS;
    nudges = await (deps.nudges ?? runNudges)(
      {
        flag: env.nudgesFlag,
        host: env.host,
        token: env.token,
        contactId: env.ownerContactId,
      },
      now,
      waveDue
        ? {
            quotes: async () => {
              const { loadWaveBooks } = await import("@/server/owner/wave.server");
              return (await loadWaveBooks()).quotes;
            },
          }
        : {},
    );
  } catch (err) {
    console.error("[scheduled-run][nudges-failed]", err);
    nudges = { error: true };
  }

  let notices: ScheduledResult["notices"];
  try {
    notices = await (deps.notices ?? watchNotices)(now);
  } catch (err) {
    console.error("[scheduled-run][notice-watch-failed]", err);
    notices = { error: true };
  }

  let wave: ScheduledResult["wave"];
  try {
    wave = await (deps.wave ?? checkWaveHealth)(now, env.host);
  } catch (err) {
    console.error("[scheduled-run][wave-check-failed]", err);
    wave = { error: true };
  }

  if (log && id) {
    await log.finish(id, { reminders, nudges, notices, wave }).catch(() => undefined);
    await log.prune(new Date(now - KEEP_RUNS_MS).toISOString()).catch(() => undefined);
  }
  return { logged: id !== null, missedMinutes, reminders, nudges, notices, wave };
}
