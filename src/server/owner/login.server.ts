import { createClient } from "@supabase/supabase-js";

/**
 * Sends a sign-in email only to allow-listed addresses. Callers always get the
 * same neutral reply. Accounts are created here (never by public sign-up).
 */
export async function sendOwnerLink(email: string, redirectTo: string): Promise<void> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data } = await supabaseAdmin
    .from("owner_allowlist")
    .select("email")
    .eq("email", email)
    .maybeSingle();
  if (!data) return;

  const { error: createErr } = await supabaseAdmin.auth.admin.createUser({
    email,
    email_confirm: true,
  });
  if (createErr && !/already|exists|registered/i.test(createErr.message)) {
    console.error("[owner][login] create user failed:", createErr.message);
    return;
  }

  const url = process.env["SUPABASE_URL"];
  const key = process.env["SUPABASE_PUBLISHABLE_KEY"];
  if (!url || !key) return;
  const anon = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, flowType: "implicit" },
  });
  const { error } = await anon.auth.signInWithOtp({
    email,
    options: { shouldCreateUser: false, emailRedirectTo: redirectTo },
  });
  if (error) console.error("[owner][login] send link failed:", error.message);
}
