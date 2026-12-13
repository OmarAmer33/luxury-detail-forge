// The one record of whether Wave can be read. Every real read of his books
// leaves its outcome here, with the actual failure (step, status, message),
// so a dead Wave link is a stored fact instead of a line nobody saw.
// Writes only our own table. Never throws: a failed note must not fail a read.
import type { WaveHealthRow } from "@/lib/owner/wave-health";

export type WaveFailDetail = {
  stage: "config" | "connect" | "http" | "graphql" | "business" | "pages" | "other";
  status: number | null;
  message: string;
};
export type WaveOutcome =
  | { ok: true; ms: number }
  | { ok: false; ms: number; detail: WaveFailDetail };

const cap = () => AbortSignal.timeout(3000);
const LIVE_HOSTS = new Set(["topeliteauto.com", "www.topeliteauto.com"]);
/**
 * Only the live site's reads are noted. Previews share this database and can
 * read Wave while the live site cannot, so a preview read must never mark it fine.
 */
export const notesWaveHealth = (host: string | null | undefined): boolean =>
  !!host && LIVE_HOSTS.has(host.trim().toLowerCase().replace(/:\d+$/, "").replace(/\.$/, ""));

/** The host of the request being answered, or null when there is none. */
export async function requestHost(): Promise<string | null> {
  try {
    const { getRequest } = await import("@tanstack/react-start/server");
    return new URL(getRequest().url).hostname;
  } catch {
    return null;
  }
}
/** The scheduled run checks Wave at most this often. */
export const WAVE_CHECK_EVERY_MS = 55 * 60_000;

export async function recordWaveRead(
  source: string,
  outcome: WaveOutcome,
  now = Date.now(),
): Promise<void> {
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const at = new Date(now).toISOString();
    if (outcome.ok) {
      const { error } = await supabaseAdmin
        .from("wave_health")
        .upsert({
          id: "wave",
          checked_at: at,
          last_ok_at: at,
          failing_since: null,
          fails_in_a_row: 0,
          last_source: source,
          last_stage: null,
          last_status: null,
          last_message: null,
          last_ms: outcome.ms,
        })
        .abortSignal(cap());
      if (error) console.error("[wave-health][note-failed]", error.message);
      return;
    }
    const { data } = await supabaseAdmin
      .from("wave_health")
      .select("failing_since,fails_in_a_row")
      .eq("id", "wave")
      .abortSignal(cap())
      .maybeSingle();
    // last_ok_at is left out on purpose so the last good read survives.
    const { error } = await supabaseAdmin
      .from("wave_health")
      .upsert({
        id: "wave",
        checked_at: at,
        failing_since: data?.failing_since ?? at,
        fails_in_a_row: (data?.fails_in_a_row ?? 0) + 1,
        last_source: source,
        last_stage: outcome.detail.stage,
        last_status: outcome.detail.status,
        last_message: outcome.detail.message.slice(0, 500),
        last_ms: outcome.ms,
      })
      .abortSignal(cap());
    if (error) console.error("[wave-health][note-failed]", error.message);
  } catch (err) {
    console.error("[wave-health][note-failed]", err);
  }
}

/** The stored record; null when nothing has ever been noted. Throws when it cannot be read. */
export async function readWaveHealth(): Promise<WaveHealthRow | null> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data, error } = await supabaseAdmin
    .from("wave_health")
    .select("checked_at,last_ok_at,failing_since,fails_in_a_row,last_stage,last_status")
    .eq("id", "wave")
    .abortSignal(cap())
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  return {
    checkedAt: data.checked_at,
    lastOkAt: data.last_ok_at,
    failingSince: data.failing_since,
    failsInARow: data.fails_in_a_row,
    stage: data.last_stage,
    status: data.last_status,
  };
}

export type WaveCheck = { checked: false } | { checked: true; ok: boolean };

/** The scheduled look at Wave: one small read, at most hourly, noted either way. */
export async function checkWaveHealth(
  now = Date.now(),
  host: string | null = null,
): Promise<WaveCheck> {
  if (!notesWaveHealth(host)) return { checked: false };
  const row = await readWaveHealth().catch(() => null);
  if (row && now - Date.parse(row.checkedAt) < WAVE_CHECK_EVERY_MS) return { checked: false };
  const { probeWave } = await import("./wave.server");
  return { checked: true, ok: await probeWave("schedule", undefined, host) };
}
