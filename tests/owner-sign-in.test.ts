// The emailed code is the only way into the shop app. A link opened from the
// mail app signs in the browser and never the app on the home screen, so no
// screen may offer one and no code may ask the sign-in service to send one.
import { describe, expect, test } from "bun:test";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const read = (p: string) => readFileSync(join(import.meta.dir, "..", p), "utf8");
const walk = (dir: string): string[] =>
  readdirSync(join(import.meta.dir, "..", dir)).flatMap((n) => {
    const p = `${dir}/${n}`;
    return statSync(join(import.meta.dir, "..", p)).isDirectory() ? walk(p) : [p];
  });

describe("owner sign-in is by code only", () => {
  const login = read("src/routes/app_.login.tsx");

  test("the sign-in screen asks for a code straight away and never mentions a link", () => {
    expect(login).toContain("Email me a code");
    expect(login).toContain('type: "email"');
    // The page's own head tags aside, the word does not appear at all.
    expect(login.replace(/links: ownerHeadLinks/, "")).not.toMatch(/\blinks?\b/i);
    expect(login).not.toMatch(/instead|another way/i);
  });

  test("a code that has not arrived has a next step on the screen: send a new one, and where to look", () => {
    expect(login).toContain("Send a new code");
    expect(login).toMatch(/junk or spam/);
    expect(login).toContain("Use a different email");
  });

  test("the page an old emailed link lands on sends nothing and points at the code", () => {
    const old = read("src/routes/app_.auth.callback.tsx");
    expect(old).not.toMatch(/useServerFn|ownerRequest|supabase/);
    expect(old).toContain("/app/login");
  });

  test("nothing in the app asks the sign-in service to email a link or sign in from one", () => {
    const files = walk("src").filter((p) => /\.(ts|tsx)$/.test(p) && !p.endsWith(".gen.ts"));
    for (const p of files) {
      const s = read(p);
      expect([p, /signInWithOtp|emailRedirectTo|exchangeCodeForSession/.test(s)]).toEqual([
        p,
        false,
      ]);
      if (p !== "src/server/owner/login.server.ts")
        expect([p, /generateLink|action_link/.test(s)]).toEqual([p, false]);
    }
    const server = read("src/server/owner/login.server.ts");
    expect(server).not.toMatch(/action_link|redirectTo/);
  });

  test("no owner-facing words offer a sign-in link", () => {
    const seen = walk("src").filter(
      (p) => /^src\/(routes\/app|components\/owner|lib\/owner)/.test(p) && /\.(ts|tsx)$/.test(p),
    );
    for (const p of seen)
      expect([
        p,
        /sign-in link|magic link|link to sign in|new link|link expired/i.test(read(p)),
      ]).toEqual([p, false]);
  });
});

describe("the logo shows in both themes", () => {
  test("owner screens draw the logo only through ShopLogo, which carries both drawings", () => {
    const owner = walk("src").filter(
      (p) => /^src\/(routes\/app|components\/owner)/.test(p) && /\.tsx?$/.test(p),
    );
    for (const p of owner)
      if (p !== "src/components/owner/ShopLogo.tsx")
        expect([p, /assets\/logo/.test(read(p))]).toEqual([p, false]);
    const logo = read("src/components/owner/ShopLogo.tsx");
    expect(logo).toContain('"@/assets/logo-dark.png"');
    expect(logo).toContain('"@/assets/logo.png"');
    expect(logo).toMatch(/src=\{logoForDark\}[\s\S]*?app-logo-for-dark/);
    expect(logo).toMatch(/src=\{logoForLight\}[\s\S]*?app-logo-for-light/);
  });

  test("each theme shows exactly one drawing: white lettering on dark, black on light", () => {
    const css = read("src/styles.css");
    const dark = css.slice(
      css.indexOf("--app-scheme: dark;"),
      css.indexOf("@media (prefers-color-scheme: light)"),
    );
    expect(dark).toContain("--app-logo-for-dark: block;");
    expect(dark).toContain("--app-logo-for-light: none;");
    // Light is written twice: the phone's own setting, and his choice in Account.
    expect(
      css.match(
        /--app-scheme: light;\s*--app-logo-for-dark: none;\s*--app-logo-for-light: block;/g,
      ),
    ).toHaveLength(2);
  });
});
