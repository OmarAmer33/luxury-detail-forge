// The live server (Cloudflare Workers) checks the receiver of built-in
// functions: `deps.fetch(url)` with `deps.fetch = globalThis.fetch` throws
// "TypeError: Illegal invocation" before any network call. Node and Bun do not
// check, which is how Wave read fine everywhere except topeliteauto.com on
// 13 Dec 2026.
//
// The real check lives in Cloudflare and cannot run here. This file only
// guards the binding: it swaps in a fetch that refuses a wrong receiver the
// way Workers does, and checks that every place the app hands the global
// fetch to other code still reaches it.
import { afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

mock.module("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => options,
}));
// A stand-in database: every write succeeds, nothing is stored.
function table(): unknown {
  const p: unknown = new Proxy(() => undefined, {
    get(_t, prop) {
      if (prop === "then") return (ok: (v: unknown) => unknown) => ok({ data: [], error: null });
      return () => p;
    },
  });
  return p;
}
mock.module("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: { from: () => table() },
}));

const realFetch = globalThis.fetch;
const env = { ...process.env };
let reached: string[] = [];
let refused = 0;

/** Answers like the real thing, but only when called the way Workers allows. */
function strictFetch(answer: (url: string) => unknown) {
  globalThis.fetch = function (this: unknown, input: string | URL | Request) {
    if (this !== undefined && this !== globalThis) {
      refused += 1;
      throw new TypeError("Illegal invocation: function called with incorrect `this` reference.");
    }
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    reached.push(url);
    return Promise.resolve(Response.json(answer(url)));
  } as typeof fetch;
}

afterEach(() => {
  globalThis.fetch = realFetch;
  process.env = { ...env };
  reached = [];
  refused = 0;
});

describe("the strict stand-in behaves like the live server", () => {
  test("called on another object it refuses; detached or bound it answers", async () => {
    strictFetch(() => ({}));
    const holder = { fetch: globalThis.fetch };
    expect(() => holder.fetch("https://x.test/a")).toThrow("Illegal invocation");
    const detached = globalThis.fetch;
    await detached("https://x.test/b");
    await { fetch: globalThis.fetch.bind(globalThis) }.fetch("https://x.test/c");
    expect(reached).toEqual(["https://x.test/b", "https://x.test/c"]);
  });
});

describe("Wave reads", () => {
  test("the default connection reaches fetch with a receiver the live server accepts", async () => {
    const { waveRead } = await import("../src/server/owner/wave.server");
    process.env["LOVABLE_API_KEY"] = "k";
    process.env["WAVEAPPS_API_KEY"] = "c";
    strictFetch(() => ({ data: { ok: true } }));
    // No deps given: this is the path the live site takes.
    expect(await waveRead<{ ok: boolean }>("query{ ok }", {})).toEqual({ ok: true });
    expect(refused).toBe(0);
    expect(reached).toHaveLength(1);
  });
});

describe("the website's quote request", () => {
  let post: (args: { request: Request }) => Promise<Response>;
  beforeAll(async () => {
    const { Route } = await import("../src/routes/api/public/request-quote");
    post = (Route as unknown as { server: { handlers: { POST: typeof post } } }).server.handlers
      .POST;
  });

  test("its CRM and email calls reach fetch with a receiver the live server accepts", async () => {
    process.env["GHL_PRIVATE_INTEGRATION_TOKEN"] = "t";
    process.env["RESEND_API_KEY"] = "r";
    strictFetch((url) => (url.includes("resend") ? { id: "e1" } : { contact: { id: "c1" } }));
    const res = await post({
      request: new Request("https://topeliteauto.com/api/public/request-quote", {
        method: "POST",
        body: JSON.stringify({
          name: "Jamie Example",
          phone: "(555) 010-0000",
          email: "test@example.com",
          vehicle: "2020 Test Car",
          condition: "Good",
          service: "Vinyl Wrap",
        }),
      }),
    });
    expect(refused).toBe(0);
    expect(await res.json()).toEqual({ success: true, emailSent: true, crmSynced: true });
    expect(reached.some((u) => u.includes("/contacts/upsert"))).toBe(true);
    expect(reached.some((u) => u.includes("api.resend.com"))).toBe(true);
  });
});

describe("no unbound global fetch is handed out anywhere in the app", () => {
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (/\.(ts|tsx|js)$/.test(name)) files.push(path);
    }
  };
  walk("src");
  walk("public/app");

  test("a global fetch taken as a value is always bound", () => {
    // `globalThis.fetch(...)` and `.bind(...)` are fine; storing it bare is the trap.
    const bare = /\b(?:globalThis|self|window|global)\.fetch\b(?!\s*\(|\s*\.bind\()/;
    // `fetch` used as a value: `fetch: fetch`, `= fetch;`, `{ fetch }`, `(fetch)`.
    const asValue = /(?:[:=(,]\s*|\{\s*)fetch\s*(?:[,;)}]|$)/;
    const hits: string[] = [];
    for (const file of files) {
      readFileSync(file, "utf8")
        .split("\n")
        .forEach((line, i) => {
          if (/^\s*(\/\/|\*|\/\*)/.test(line)) return;
          if (bare.test(line) || asValue.test(line)) hits.push(`${file}:${i + 1}: ${line.trim()}`);
        });
    }
    expect(hits).toEqual([]);
  });
});
