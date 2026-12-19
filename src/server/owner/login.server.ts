import { signInEmail, SIGN_IN_FROM } from "@/lib/owner/sign-in-email";
import { sendSignInEmailBypassingAllowlist } from "@/server/outbound/send-gate.server";

const SEND_TIMEOUT_MS = 8000;

/**
 * Sends a sign-in email only to allow-listed addresses. Callers always get the
 * same neutral reply. Accounts are created here (never by public sign-up).
 *
 * The sign-in service only makes the code and the link here; it sends nothing.
 * We send our own email carrying both, so the link works in a browser and the
 * code can be typed into the installed app. Neither is ever logged.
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

  const { data: made, error: linkErr } = await supabaseAdmin.auth.admin.generateLink({
    type: "magiclink",
    email,
    options: { redirectTo },
  });
  const code = made?.properties?.email_otp;
  const link = made?.properties?.action_link;
  if (linkErr || !code || !link) {
    console.error("[owner][login] make sign-in failed:", linkErr?.message ?? "nothing returned");
    return;
  }
  // The sign-in service decides how long the code is. The page takes six to
  // ten digits, so only a code it could never accept is an error.
  if (!/^\d{6,10}$/.test(code))
    console.error(
      "[owner][login] the sign-in code cannot be typed into the page; length",
      code.length,
    );
  if (made.properties.redirect_to !== redirectTo)
    console.error("[owner][login] the sign-in link will not land on the page that was asked for");

  const apiKey = process.env["RESEND_API_KEY"];
  if (!apiKey) {
    console.error("[owner][login] sign-in email not sent: no email key");
    return;
  }
  try {
    const res = await sendSignInEmailBypassingAllowlist({
      apiKey,
      from: SIGN_IN_FROM,
      to: email,
      ...signInEmail({ code, link }),
      timeoutMs: SEND_TIMEOUT_MS,
    });
    if (!res.ok)
      console.error("[owner][login] sign-in email failed:", res.status, await res.text());
    // Said on success too, so "did it leave" is read from the logs and never
    // inferred from silence. The status and the code's length; never the code.
    else
      console.log(
        "[owner][login] sign-in email accepted by the email service: status",
        res.status,
        "code length",
        code.length,
      );
  } catch (err) {
    console.error(
      "[owner][login] sign-in email failed:",
      err instanceof Error ? err.name : "error",
    );
  }
}
