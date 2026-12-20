import { expect, test } from "bun:test";
import { safeWelcomeNext, welcomeRequired } from "../src/lib/owner/welcome";

const entries = [
  ["email-link entry lands on Waiting", "/app/waiting"],
  ["six-digit-code entry lands on Waiting", "/app/waiting"],
  ["an old Requests link", "/app/requests"],
  ["iOS install-then-continue entry", "/app/install"],
] as const;

for (const [name, path] of entries)
  test(`${name}: first authenticated entry requires orientation`, () => {
    expect(welcomeRequired(path, false)).toBe(true);
    expect(welcomeRequired(path, true)).toBe(false);
  });

test("orientation itself never redirect-loops and Help remains reachable", () => {
  expect(welcomeRequired("/app/welcome", false)).toBe(false);
  expect(welcomeRequired("/app/welcome", true)).toBe(false);
});

test("orientation completion returns only inside the owner app", () => {
  expect(safeWelcomeNext("/app/requests?from=email")).toBe("/app/requests?from=email");
  expect(safeWelcomeNext("/app/install")).toBe("/app/install");
  expect(safeWelcomeNext("https://evil.example")).toBe("/app");
  expect(safeWelcomeNext("//evil.example")).toBe("/app");
  expect(safeWelcomeNext(undefined)).toBe("/app");
});
