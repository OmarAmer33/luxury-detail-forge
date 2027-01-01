// The look of the shop app: two themes from tokens, a headline that says only
// what was read, and a row that is two short lines with one thing on the right.
import { describe, expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { ExpandRow } from "@/components/owner/Row";
import { Headline } from "@/components/owner/OwnerShell";
import { QuoteInline } from "@/components/owner/QuoteInline";
import { THEME_BOOT_SCRIPT, THEME_CHOICES, THEME_KEY, parseTheme } from "@/lib/owner/theme";
import { ownerHeadLinks, ownerHeadMeta } from "@/lib/owner/head";
import type { QuotePreview } from "@/lib/owner/quote-preview";

const css = readFileSync("src/styles.css", "utf8");
const lum = (hex: string) => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const [r, g, b] = c.map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
  return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0);
};
const ratio = (a: string, b: string) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return ((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05);
};
/** The token values of one theme, read from the stylesheet itself. */
function theme(which: "dark" | "light"): Record<string, string> {
  const start =
    which === "dark"
      ? css.search(/:root \{\s*--app-bg/)
      : css.indexOf(':root[data-owner-theme="light"]');
  expect(start).toBeGreaterThan(0);
  const block = css.slice(start, css.indexOf("}", start));
  return Object.fromEntries(
    [...block.matchAll(/--app-([a-z-]+):\s*(#[0-9A-Fa-f]{6})/g)].map((m) => [
      m[1],
      (m[2] ?? "").toUpperCase(),
    ]),
  ) as Record<string, string>;
}

describe("two themes, both readable", () => {
  for (const which of ["dark", "light"] as const) {
    const t = theme(which);
    test(`${which}: every colour used for small words is 4.5:1 on the page and on a card`, () => {
      for (const word of ["text", "muted", "red-text", "gold-text", "green"]) {
        for (const ground of ["bg", "surface"]) {
          const r = ratio(t[word] ?? "", t[ground] ?? "");
          expect({ which, word, ground, ok: r >= 4.5 }).toEqual({ which, word, ground, ok: true });
        }
      }
    });
    test(`${which}: words on a filled red, gold or green are 4.5:1`, () => {
      for (const fill of ["red", "gold", "green"]) {
        const r = ratio(t[`on-${fill}`] ?? "", t[fill] ?? "");
        expect({ which, fill, ok: r >= 4.5 }).toEqual({ which, fill, ok: true });
      }
    });
    test(`${which}: the faint colour and the accents hold 3:1 for large type and icons`, () => {
      for (const word of ["faint", "red", "gold", "green"])
        expect(ratio(t[word] ?? "", t["bg"] ?? "")).toBeGreaterThanOrEqual(3);
    });
  }
  test("the two tints for small words are named tokens with the approved values", () => {
    // #D22630 is 3.8:1 as small words on dark; #9A6B00 is 4.27:1 on a light card.
    expect(theme("dark")["red-text"]).toBe("#FF6B73");
    expect(theme("light")["gold-text"]).toBe("#8C6100");
    for (const name of ["red-text", "gold-text"])
      expect(css).toContain(`--color-app-${name}: var(--app-${name});`);
    // The values live in the stylesheet's theme blocks and nowhere else.
    const loose = [...css.matchAll(/^.*#(?:ff6b73|8c6100)\b.*$/gim)]
      .map((m) => m[0].trim())
      .filter((l) => !/^--app-(?:red|gold)-text:/.test(l));
    expect(loose).toEqual([]);
  });
  test("the light accents are the darkened ones, never the dark theme's", () => {
    const light = theme("light");
    expect(light).toMatchObject({ red: "#B3121E", gold: "#9A6B00", green: "#117A46" });
    expect(theme("dark")).toMatchObject({ red: "#D22630", gold: "#E8B33C", green: "#58C98A" });
  });
  test("following the phone and choosing Light give the same colours", () => {
    const followed = css.slice(css.indexOf("@media (prefers-color-scheme: light)"));
    const a = [...followed.slice(0, followed.indexOf("}")).matchAll(/--app-[a-z-]+:[^;]+;/g)];
    const chosen = css.slice(css.indexOf(':root[data-owner-theme="light"]'));
    const b = [...chosen.slice(0, chosen.indexOf("}")).matchAll(/--app-[a-z-]+:[^;]+;/g)];
    expect(a.length).toBeGreaterThan(10);
    expect(a.map((m) => m[0])).toEqual(b.map((m) => m[0]));
  });
});

describe("no colour that only works in one theme", () => {
  const files = [
    ...readdirSync("src/components/owner").map((f) => `src/components/owner/${f}`),
    ...readdirSync("src/routes")
      .filter((f) => f.startsWith("app"))
      .map((f) => `src/routes/${f}`),
    "src/lib/owner/navigation.ts",
  ].filter((f) => /\.tsx?$/.test(f));
  test("owner screens name only theme tokens", () => {
    const literal =
      /\b(?:text|bg|border(?:-[tblrxy])?|divide|ring|fill|stroke|placeholder|outline|decoration|from|to|via)-(?:white|black|section-dark|border-dark|star-gold|owner-field|success|red|red-soft|primary|foreground|background|muted|card|(?:gray|zinc|neutral|slate|stone|red|green|amber|yellow|emerald)-\d+|\[#[0-9A-Fa-f]+\])/;
    const hex = /#[0-9A-Fa-f]{6}\b|rgba?\(|oklch\(/;
    const bad = files.flatMap((f) =>
      readFileSync(f, "utf8")
        .split("\n")
        .filter((l) => literal.test(l) || hex.test(l))
        .map((l) => `${f}: ${l.trim().slice(0, 90)}`),
    );
    expect(bad).toEqual([]);
  });
  test("words are never coloured with the plain red or gold: only their -text partners", () => {
    // text-app-red is 3.8:1 on dark and text-app-gold 4.27:1 on a light card. Edges and fills may use them.
    const wrong = /\b(?:text|placeholder|decoration)-app-(?:red|gold)(?![\w-])/;
    const bad = files.flatMap((f) =>
      readFileSync(f, "utf8")
        .split("\n")
        .filter((l) => wrong.test(l))
        .map((l) => `${f}: ${l.trim().slice(0, 90)}`),
    );
    expect(bad).toEqual([]);
  });
});

describe("the choice of theme", () => {
  test("three options, following the phone first, and anything unknown follows the phone", () => {
    expect(THEME_CHOICES.map((c) => c.label)).toEqual(["Follow my phone", "Dark", "Light"]);
    expect(parseTheme(null)).toBe("system");
    expect(parseTheme("sepia")).toBe("system");
    expect(parseTheme("light")).toBe("light");
  });
  test("the choice is applied before the first paint, from this device only", () => {
    expect(THEME_BOOT_SCRIPT).toContain(THEME_KEY);
    expect(THEME_BOOT_SCRIPT).toContain("data-owner-theme");
  });
  test("the status bar has a colour for each phone setting, and both faces are loaded", () => {
    const bars = ownerHeadMeta.filter((m) => "name" in m && m.name === "theme-color");
    expect(bars.map((m) => m.content)).toEqual(["#0B0B0D", "#FFFFFF"]);
    const fonts = ownerHeadLinks.map((l) => l.href).join(" ");
    expect(fonts).toContain("Archivo:ital,wght@0,700;0,800;1,700;1,800");
    expect(fonts).toContain("Inter:wght@400;500;600");
    expect(css).toMatch(/--font-lead: "Archivo", .+sans-serif;/);
    expect(css).toMatch(/--font-body: "Inter", .+sans-serif;/);
  });
});

describe("the row", () => {
  const row = (over: Partial<Parameters<typeof ExpandRow>[0]>) =>
    renderToStaticMarkup(
      <ExpandRow
        rowId="r"
        lead="10:00 AM"
        who="Maria Cota"
        what="Full Detail"
        chip="Later"
        open={false}
        onToggle={() => {}}
        {...over}
      >
        <p>detail</p>
      </ExpandRow>,
    );
  const title = (html: string) => /data-row-title[^>]*>([^<]*)</.exec(html)?.[1];
  test("the car leads when there is one, the person when there is not: never a blank or a dash", () => {
    expect(title(row({ title: "White Tesla Model 3" }))).toBe("White Tesla Model 3");
    for (const none of [undefined, null, "", "   "])
      expect(title(row({ title: none }))).toBe("Maria Cota");
    expect(row({ title: null })).not.toMatch(/data-row-title[^>]*>\s*(—|-)?\s*</);
  });
  test("the person is not said twice when they lead", () => {
    expect(row({ title: null }).match(/Maria Cota/g)?.length).toBe(1);
    expect(row({ title: "White Tesla" }).match(/Maria Cota/g)?.length).toBe(1);
  });
  test("the right-hand slot holds exactly one thing, and neither line wraps", () => {
    const html = row({ title: "White Tesla" });
    const button = /<button[\s\S]*<\/button>/.exec(html)?.[0] ?? "";
    // Three children: the two text lines, the one figure, and the arrow that says it opens.
    expect(button.match(/data-row-lead/g)?.length).toBe(1);
    expect(button.match(/<svg/g)?.length).toBe(1);
    expect(button.match(/truncate/g)?.length).toBe(3);
    expect(button).toContain("min-h-14");
  });
  test("every row shows that it opens: a muted arrow after the figure, turned over while open", () => {
    const arrow = (html: string) => /<svg[^>]*data-row-arrow[^>]*>/.exec(html)?.[0] ?? "";
    const shut = arrow(row({}));
    const opened = arrow(row({ open: true }));
    for (const a of [shut, opened]) {
      expect(a).toContain("text-app-muted");
      expect(a).toContain("shrink-0");
      expect(a).toContain('aria-hidden="true"');
    }
    expect(shut).not.toContain("rotate-180");
    expect(opened).toContain("rotate-180");
    // After the figure, never before it, and never in place of it.
    const html = row({ lead: "$405.18" });
    expect(html.indexOf("data-row-arrow")).toBeGreaterThan(html.indexOf("data-row-lead"));
    expect(html).toContain("$405.18");
  });
  test("the edge says the state: gold soon, red missed or overdue, green done, none for ordinary", () => {
    expect(row({ tone: "watch" })).toContain("border-l-app-gold");
    expect(row({ tone: "urgent" })).toContain("border-l-app-red");
    expect(row({ tone: "good" })).toContain("border-l-app-green");
    expect(row({ tone: "plain" })).toContain("border-l-transparent");
    expect(row({ tone: "quiet" })).toContain("border-l-transparent");
  });
});

describe("the headline", () => {
  test("two lines, the second in italic; one line when there is nothing honest for a second", () => {
    const two = renderToStaticMarkup(<Headline first="You're" second="clear." />);
    expect(two).toMatch(
      /<span class="block">You&#x27;re<\/span><span class="block italic">clear\.<\/span>/,
    );
    const one = renderToStaticMarkup(<Headline first="Waiting" />);
    expect(one.match(/<span/g)?.length).toBe(1);
  });
});

describe("a quote inside the conversation", () => {
  const preview: QuotePreview = {
    found: true,
    state: "open",
    askedAt: "2026-12-21T15:00:00Z",
    validDays: 30,
    anyway: false,
    sheets: [
      {
        customer: "Maria Cota",
        email: "maria@example.com",
        newToWave: false,
        lines: [
          {
            name: "Elite Full Detail (SUV/Pick Ups)",
            quantity: 1,
            unitCents: 38000,
            source: "list",
            listCents: null,
            discountCents: 2850,
            taxed: true,
            taxCents: 2329,
            totalCents: 37479,
          },
          {
            name: "Headlight Restoration",
            quantity: 1,
            unitCents: 9999,
            source: "yours",
            listCents: 12000,
            discountCents: 750,
            taxed: true,
            taxCents: 613,
            totalCents: 9862,
          },
        ],
        discount: { kind: "percent", percent: 7.5 },
        subtotalCents: 47999,
        discountCents: 3600,
        taxCents: 2942,
        totalCents: 47341,
        replacesNote: null,
      },
    ],
  };
  const link = <a href="/app/quote/x">Open the full quote</a>;
  const draw = (p: QuotePreview | null, status: "pending" | "error" | "success") =>
    renderToStaticMarkup(<QuoteInline open={link} preview={p} status={status} />);
  test("every line, the discount, the tax and the total are the record's own", () => {
    const html = draw(preview, "success");
    expect(html.match(/data-quote-inline-line/g)?.length).toBe(2);
    for (const s of [
      "$380.00",
      "$99.99",
      "-$36.00",
      "$29.42",
      "$473.41",
      "Your figure, not from your price list",
      "Open the full quote",
    ])
      expect(html).toContain(s);
  });
  test("when the quote cannot be read here, the way to the full preview is still there and no figure is drawn", () => {
    for (const html of [
      draw(null, "pending"),
      draw(null, "error"),
      draw({ found: false, why: "unreadable" }, "success"),
    ]) {
      expect(html).toContain("Open the full quote");
      expect(html).not.toContain("$");
    }
  });
});
