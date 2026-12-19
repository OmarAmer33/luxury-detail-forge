// The one sign-in email for the shop app. It carries BOTH ways in: a link for
// a browser, and the code for the installed home-screen app, which a link
// opened from the mail app can never reach on an iPhone. Pure: no sending here.

export const SIGN_IN_FROM = "Top Elite Auto Shop App <signin@mail.topeliteauto.com>";
export const SIGN_IN_SUBJECT = "Sign in to the Top Elite Auto shop app";

const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * Split in two so it is easy to read across: "123456" as "123 456" and
 * "12345678" as "1234 5678". The sign-in service decides the length (it makes
 * eight digits today), so nothing here may assume six. Anything else is left
 * as it came.
 */
export const spacedCode = (code: string) =>
  /^(\d{6}|\d{8})$/.test(code)
    ? `${code.slice(0, code.length / 2)} ${code.slice(code.length / 2)}`
    : code;

export function signInEmail(input: { code: string; link: string }): {
  subject: string;
  text: string;
  html: string;
} {
  const { code, link } = input;
  const text = [
    "Your sign-in code for the Top Elite Auto shop app:",
    "",
    code,
    "",
    "Type every digit into the app where it asks for a code.",
    "",
    "Or open this link to sign in on this device:",
    link,
    "",
    "Use either one. They work once and only for a short time, and asking for a new email cancels this one.",
    "",
    "This was requested for the Top Elite Auto shop app. If it wasn't you, ignore this email and nothing will happen.",
  ].join("\n");
  const safeLink = escapeHtml(link);
  const html = `<!doctype html>
<html><body style="font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#0a0a0a;background:#ffffff;padding:24px;">
  <p style="margin:0 0 12px;font-size:16px;">Your sign-in code for the Top Elite Auto shop app:</p>
  <p style="margin:0 0 12px;font-size:40px;line-height:1.2;font-weight:700;letter-spacing:4px;font-family:Menlo,Consolas,monospace;">${escapeHtml(spacedCode(code))}</p>
  <p style="margin:0 0 28px;font-size:16px;color:#333;">Type every digit into the app where it asks for a code.</p>
  <p style="margin:0 0 12px;font-size:16px;">Or sign in on this device with the link:</p>
  <p style="margin:0 0 28px;"><a href="${safeLink}" style="display:inline-block;background:#0a0a0a;color:#ffffff;text-decoration:none;font-size:18px;font-weight:600;padding:14px 22px;border-radius:10px;">Sign in</a></p>
  <p style="margin:0 0 12px;font-size:14px;color:#555;">Use either one. They work once and only for a short time, and asking for a new email cancels this one.</p>
  <p style="margin:0;font-size:14px;color:#555;">This was requested for the Top Elite Auto shop app. If it wasn't you, ignore this email and nothing will happen.</p>
</body></html>`;
  return { subject: SIGN_IN_SUBJECT, text, html };
}
