import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { isOwnerAppPath } from "../src/lib/owner-path";
import { GTAG_IDS, GTAG_LOADER, TAG_HOSTS, isTagHost } from "../src/lib/marketing-tag";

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
  const lib = readFileSync("src/lib/marketing-tag.ts", "utf8");
  test("the loader and structured data render only when not ownerApp", () => {
    const gated = src.slice(src.indexOf("{!ownerApp && ("), src.indexOf("</head>"));
    expect(gated).toContain("GTAG_LOADER");
    expect(gated).toContain("application/ld+json");
  });
  test("there is exactly one loader in the whole source", () => {
    const files = [
      ...new Bun.Glob("src/**/*.{ts,tsx}").scanSync("."),
      ...new Bun.Glob("public/**/*.{html,js}").scanSync("."),
    ];
    const holders = files.filter((f) => /googletagmanager\.com/.test(readFileSync(f, "utf8")));
    expect(holders).toEqual(["src/lib/marketing-tag.ts"]);
    expect(lib.match(/googletagmanager\.com\/gtag/g)?.length).toBe(1);
    expect(src).not.toContain("<script async");
    expect(src.match(/GTAG_LOADER \}\}/g)?.length).toBe(1);
  });
  test("both tag ids are still configured for marketing pages", () => {
    expect(GTAG_LOADER).toContain("gtag('config','G-X6RCS9SVQW')");
    expect(GTAG_LOADER).toContain("gtag('config','AW-10789482788')");
    expect([...GTAG_IDS]).toEqual(["G-X6RCS9SVQW", "AW-10789482788"]);
  });
});

describe("the Google tag loads on the live domain only", () => {
  test("only the two live hostnames qualify", () => {
    expect([...TAG_HOSTS]).toEqual(["topeliteauto.com", "www.topeliteauto.com"]);
    for (const h of [
      "topeliteauto.com",
      "www.topeliteauto.com",
      "WWW.TopEliteAuto.com",
      "topeliteauto.com.",
    ])
      expect(isTagHost(h)).toBe(true);
  });
  for (const h of [
    "id-preview-1--1f172757-97e6-47a0-82b8-6b4008559e2e.lovable.app",
    "id-preview--1f172757-97e6-47a0-82b8-6b4008559e2e.lovable.app",
    "top-elite-auto.lovable.app",
    "localhost",
    "127.0.0.1",
    "topeliteauto.com.evil.example",
    "eviltopeliteauto.com",
    "app.topeliteauto.com",
    "",
    null,
    undefined,
  ])
    test(`${String(h) || "(empty)"} loads no tag`, () => expect(isTagHost(h)).toBe(false));

  // Run the loader exactly as the browser would, against a stand-in page.
  function run(hostname: string, existing?: () => void) {
    const added: { src?: string; async?: boolean }[] = [];
    const window: Record<string, unknown> = existing ? { gtag: existing } : {};
    const document = {
      createElement: () => ({}) as { src?: string; async?: boolean },
      head: { appendChild: (el: { src?: string }) => void added.push(el) },
    };
    new Function("window", "document", "location", GTAG_LOADER)(window, document, { hostname });
    return { window, added };
  }
  for (const h of ["topeliteauto.com", "www.topeliteauto.com"])
    test(`${h}: one loader, both ids configured`, () => {
      const { window, added } = run(h);
      expect(added.map((s) => s.src)).toEqual([
        "https://www.googletagmanager.com/gtag/js?id=G-X6RCS9SVQW",
      ]);
      expect(typeof window["gtag"]).toBe("function");
      const calls = (window["dataLayer"] as ArrayLike<unknown>[]).map((a) => Array.from(a));
      expect(calls[0]?.[0]).toBe("js");
      expect(calls.slice(1)).toEqual([
        ["config", "G-X6RCS9SVQW"],
        ["config", "AW-10789482788"],
      ]);
    });
  for (const h of [
    "id-preview-1--1f172757-97e6-47a0-82b8-6b4008559e2e.lovable.app",
    "top-elite-auto.lovable.app",
    "localhost",
  ])
    test(`${h}: nothing loaded, no gtag, no dataLayer`, () => {
      const { window, added } = run(h);
      expect(added).toEqual([]);
      expect(window["gtag"]).toBeUndefined();
      expect(window["dataLayer"]).toBeUndefined();
    });
  test("a second run on the live domain never adds a second loader", () => {
    expect(run("topeliteauto.com", () => {}).added).toEqual([]);
  });
  test("the booking and call conversions stay behind the gtag guard", () => {
    const book = readFileSync("src/routes/book.tsx", "utf8");
    const at = book.indexOf('send_to: "AW-10789482788/J-mTCMjO4fccEKTi6Zgo"');
    const before = book.slice(0, at);
    expect(before.lastIndexOf("json.success")).toBeGreaterThan(-1);
    expect(before.lastIndexOf('typeof (window as any).gtag === "function"')).toBeGreaterThan(
      before.lastIndexOf("json.success"),
    );
    const tracking = readFileSync("src/lib/tracking.ts", "utf8");
    expect(tracking.match(/if \(!hasGtag\(\)\) return;/g)?.length).toBe(2);
  });
});
