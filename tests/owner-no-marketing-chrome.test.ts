import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { isOwnerAppPath } from "../src/lib/owner-path";

describe("marketing chrome is not rendered on owner app routes", () => {
  const appPaths = [
    "/app",
    "/app/",
    "/app/requests",
    "/app/quotes",
    "/app/inbox",
    "/app/money",
    "/app/login",
    "/app/demo",
    "/app/welcome",
    "/app/sent",
    "/app/account",
    "/app/customers/phone:5550106604",
  ];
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

describe("marketing tag and business data are gated off /app", () => {
  const src = readFileSync("src/routes/__root.tsx", "utf8");
  test("gtag scripts and structured data render only when not ownerApp", () => {
    const gated = src.slice(src.indexOf("{!ownerApp && ("), src.indexOf("</head>"));
    expect(gated).toContain("GTAG_SRC");
    expect(gated).toContain("GTAG_INIT");
    expect(gated).toContain("application/ld+json");
    expect(src.match(/googletagmanager\.com\/gtag/g)?.length).toBe(1);
  });
  test("both tag ids are still configured for marketing pages", () => {
    expect(src).toContain("gtag('config', 'G-X6RCS9SVQW')");
    expect(src).toContain("gtag('config', 'AW-10789482788')");
  });
});
