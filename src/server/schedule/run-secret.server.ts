// Who may start the scheduled run. The caller sends a secret in x-run-secret;
// this decides whether it is the right one. The secret is taken from
// SCHEDULED_RUN_SECRET when that is set, and otherwise from the database's
// own secure store (public.scheduled_run_secret(), server-only), which is
// where the database timer reads it from too. So nothing has to be pasted
// anywhere. The value is never logged and never put in a response.
export const MIN_SECRET_LENGTH = 16;
const LOOKUP_TIMEOUT_MS = 3000;

/** Takes the same time whatever the first differing character is. */
export function sameSecret(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

const strong = (s: string | null | undefined): s is string =>
  typeof s === "string" && s.length >= MIN_SECRET_LENGTH;

/** The stored secret, or null when there is none. Throws when it cannot be read. */
export type SecretLookup = () => Promise<string | null>;

async function fromDatabase(): Promise<string | null> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  // Named loosely on purpose: the function is created in the database by hand
  // (the migration tool will not run SQL that reads the secure store), so the
  // generated types do not list it.
  const { data, error } = (await supabaseAdmin
    .rpc("scheduled_run_secret" as never)
    .abortSignal(AbortSignal.timeout(LOOKUP_TIMEOUT_MS))) as {
    data: unknown;
    error: { code?: string } | null;
  };
  // Only the error's code: never the answer itself.
  if (error) throw new Error(`secret lookup failed (${error.code || "no code"})`);
  return typeof data === "string" ? data : null;
}

/**
 * "ok" only for the right secret. "unreadable" means the stored secret could
 * not be read at all, which is a fault of ours and not a wrong caller.
 */
export async function checkRunSecret(
  given: string,
  fromEnv: string | undefined,
  lookup: SecretLookup = fromDatabase,
): Promise<"ok" | "no" | "unreadable"> {
  // Too short to match anything acceptable, so the database is not even asked.
  if (!strong(given)) return "no";
  // The environment value wins whenever it is usable: the database is not asked.
  if (strong(fromEnv)) return sameSecret(given, fromEnv) ? "ok" : "no";
  let stored: string | null;
  try {
    stored = await lookup();
  } catch (err) {
    // The error only: it is ours or a timeout, and neither carries the secret.
    console.error(
      "[scheduled-run] stored secret unreadable:",
      err instanceof Error ? `${err.name}: ${err.message}` : "",
    );
    return "unreadable";
  }
  if (!strong(stored)) return "no";
  return sameSecret(given, stored) ? "ok" : "no";
}
