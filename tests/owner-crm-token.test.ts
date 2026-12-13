// The owner app and the website booking form each have their own CRM secret.
// Sharing one is what made every owner read fail (the form's token carries only
// what the form needs), so the split is held here: if this fails, fix the code.
import { afterEach, describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { crmFromEnv } from "../src/server/owner/guard.server";
import { CrmNotConnected, dashboardToken } from "../src/server/owner/crm-token.server";
import { todayGaps } from "../src/lib/owner/today-work";

const BOOKING_SECRET = "GHL_PRIVATE_INTEGRATION_TOKEN";
const OWNER_SECRET = "GHL_DASHBOARD_TOKEN";
const BOOKING_FILE = "src/routes/api/public/send-booking-email.ts";
/** The form's request-a-quote endpoint: the same form, the same lead record. */
const QUOTE_FILE = "src/routes/api/public/request-quote.ts";
const OWNER_FILE = "src/server/owner/crm-token.server.ts";

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}
const sources = walk("src").filter((f) => /\.(ts|tsx)$/.test(f));
const naming = (secret: string) => sources.filter((f) => readFileSync(f, "utf8").includes(secret));

describe("two CRM secrets, never shared", () => {
  test("only the website form's two endpoints name the booking form's secret", () => {
    expect(naming(BOOKING_SECRET).sort()).toEqual([QUOTE_FILE, BOOKING_FILE].sort());
  });

  test("only one owner module names the owner app's secret, and the booking endpoint never does", () => {
    expect(naming(OWNER_SECRET)).toEqual([OWNER_FILE]);
    const booking = readFileSync(BOOKING_FILE, "utf8");
    expect(booking).not.toContain("crm-token");
    expect(booking).not.toContain("guard.server");
    const quote = readFileSync(QUOTE_FILE, "utf8");
    expect(quote).not.toContain("crm-token");
    expect(quote).not.toContain("guard.server");
  });

  test("no owner code reads a secret by a name it builds, which would slip past the two checks above", () => {
    const owner = sources.filter(
      (f) => f !== OWNER_FILE && /src\/(server\/owner|lib\/owner|components\/owner)\//.test(f),
    );
    for (const f of owner) {
      const text = readFileSync(f, "utf8");
      expect([f, /process\.env\[[^"'\]]/.test(text)]).toEqual([f, false]);
      expect([f, /GHL_|_INTEGRATION_TOKEN/.test(text)]).toEqual([f, false]);
    }
  });
});

describe("a missing connection is said, never papered over", () => {
  const before = { owner: process.env[OWNER_SECRET], booking: process.env[BOOKING_SECRET] };
  afterEach(() => {
    for (const [name, value] of [
      [OWNER_SECRET, before.owner],
      [BOOKING_SECRET, before.booking],
    ] as const) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  test("with only the booking form's secret set, the owner app has no token and says not connected", () => {
    delete process.env[OWNER_SECRET];
    process.env[BOOKING_SECRET] = "booking-form-only";
    expect(dashboardToken()).toBeUndefined();
    expect(() => crmFromEnv()).toThrow(CrmNotConnected);
  });

  test("a blank value counts as unset", () => {
    process.env[OWNER_SECRET] = "   ";
    expect(dashboardToken()).toBeUndefined();
  });

  test("with its own secret set, that is the one used", () => {
    process.env[OWNER_SECRET] = "owner-app";
    process.env[BOOKING_SECRET] = "booking-form-only";
    expect(dashboardToken()).toBe("owner-app");
    expect(() => crmFromEnv()).not.toThrow();
  });

  test("Today says 'not connected' and 'no access' in different words", () => {
    const base = { wave: "ok", start: "ok" } as const;
    const unlinked = todayGaps({ ...base, messages: "unlinked" }).join(" ");
    const denied = todayGaps({ ...base, messages: "denied" }).join(" ");
    expect(unlinked).toContain("isn't connected to your CRM yet");
    expect(unlinked).not.toContain("doesn't have access");
    expect(denied).toContain("doesn't have access");
    expect(denied).not.toContain("isn't connected");
  });
});
