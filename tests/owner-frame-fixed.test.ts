import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

// The signed-in frame never scrolls: only the region between the header and
// the tabs does. Measured in a browser by tests/browser/frame-fixed.py; this
// holds the two things that keep it true in the source.
describe("the app frame stays put", () => {
  const chrome = readFileSync("src/components/owner/AppChrome.tsx", "utf8");
  const shell = readFileSync("src/components/owner/OwnerShell.tsx", "utf8");

  test("the signed-in app locks the frame", () => {
    expect(chrome).toContain("<OwnerFrame locked>");
    expect(shell).toMatch(/locked \? "overflow-hidden"/);
  });

  test("the scrolling region is the box positioned content is placed against", () => {
    const region = chrome.match(/data-owner-scroll[\s\S]*?className="([^"]+)"/)?.[1] ?? "";
    for (const word of ["relative", "min-h-0", "flex-1", "overflow-y-auto"])
      expect(region.split(" ")).toContain(word);
  });

  test("the tabs still sit above the phone's bottom inset", () => {
    expect(chrome).toMatch(
      /aria-label="Main navigation"[\s\S]{0,120}pb-\[env\(safe-area-inset-bottom\)\]/,
    );
  });
});
