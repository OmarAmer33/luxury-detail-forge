import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { makeDemoSentActivity, makeDemoThreads } from "../src/lib/owner/demo-fixtures";

const NOW = Date.parse("2026-12-07T00:13:00Z");

test("sent fixture bodies exactly match outbound thread messages", () => {
  const sent = makeDemoSentActivity(NOW);
  const outbound = Object.values(makeDemoThreads(NOW))
    .flat()
    .filter((m) => m.direction === "outbound");
  expect(
    sent
      .filter((s) => s.kind === "reply")
      .map((s) => s.body)
      .sort(),
  ).toEqual(outbound.map((m) => m.body).sort());
});

test("activity is recorded only after success and never causes a second send", () => {
  const src = readFileSync("src/lib/owner/inbox.functions.ts", "utf8");
  const send = src.indexOf("const result = await sendReply");
  const refused = src.indexOf("if (!result.sent) return result");
  const record = src.indexOf('from("owner_sent_activity").insert');
  expect(send).toBeGreaterThan(-1);
  expect(refused).toBeGreaterThan(send);
  expect(record).toBeGreaterThan(refused);
  expect(src.match(/await sendReply\(/g)).toHaveLength(1);
  expect(src).toContain("recorded: !error");
});

test("foreground return invalidates active owner queries", () => {
  const src = readFileSync("src/components/owner/AppChrome.tsx", "utf8");
  expect(src).toContain('document.addEventListener("visibilitychange", refresh)');
  expect(src).toContain('window.addEventListener("focus", refresh)');
  expect(src).toContain('queryClient.invalidateQueries({ queryKey: ["owner"] })');
});
