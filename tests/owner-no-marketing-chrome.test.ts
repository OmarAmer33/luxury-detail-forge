import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { isOwnerAppPath } from "../src/lib/owner-path";

describe("marketing chrome is not rendered on owner app routes", () => {
  const appPaths = ["/app", "/app/", "/app/requests", "/app/quotes", "/app/inbox", "/app/money", "/app/login", "/app/demo", "/app/welcome"];
  for (const p of appPaths) test(`${p} is owner app`, () => expect(isOwnerAppPath(p)).toBe(true));
  for (const p of ["/", "/apple", "/application", "/book", "/ceramic-coating"])
    test(`${p} is marketing`, () => expect(isOwnerAppPath(p)).toBe(false));

  test("__root gates both Nav and Footer on the owner-app check", () => {
    const src = readFileSync("src/routes/__root.tsx", "utf8");
    expect(src).toContain("{!ownerApp && <Nav />}");
    expect(src).toContain("{!ownerApp && <Footer />}");
    expect(src.match(/<Nav \/>/g)?.length).toBe(1);
    expect(src.match(/<Footer \/>/g)?.length).toBe(1);
  });
});
