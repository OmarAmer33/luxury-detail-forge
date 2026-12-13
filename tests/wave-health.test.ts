// Wave going quiet must be loud: every failure keeps its real cause, and a
// record nobody refreshed is never reported as fine.
import { describe, expect, test } from "bun:test";
import { WAVE_STALE_MS, waveHealthState, waveSinceLine } from "../src/lib/owner/wave-health";
import { todayGaps } from "../src/lib/owner/today-work";
import { notesWaveHealth } from "../src/server/owner/wave-health.server";
import { WaveError, probeWave, waveRead, type WaveDeps } from "../src/server/owner/wave.server";

const NOW = Date.parse("2026-12-13T17:00:00Z");
const row = (over: Record<string, unknown> = {}) => ({
  checkedAt: new Date(NOW - 60_000).toISOString(),
  lastOkAt: new Date(NOW - 60_000).toISOString(),
  failingSince: null,
  failsInARow: 0,
  stage: null,
  status: null,
  ...over,
});
const deps = (fetch: () => Promise<Response>): WaveDeps => ({
  fetch: fetch as unknown as typeof globalThis.fetch,
  lovableKey: "k",
  connectionKey: "c",
});
const caught = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return e as WaveError;
  }
  throw new Error("did not fail");
};

describe("is Wave readable", () => {
  test("never checked is not fine", () => expect(waveHealthState(null, NOW)).toBe("unchecked"));
  test("a recent good read is fine", () => expect(waveHealthState(row(), NOW)).toBe("ok"));
  test("one failed read is failing", () =>
    expect(waveHealthState(row({ failsInARow: 1 }), NOW)).toBe("failing"));
  test("a good read nobody has repeated for over three hours is stale, not fine", () => {
    const old = new Date(NOW - WAVE_STALE_MS - 1).toISOString();
    expect(waveHealthState(row({ checkedAt: old, lastOkAt: old }), NOW)).toBe("stale");
  });
});

describe("a failed read keeps its real cause", () => {
  test("no answer at all: the error's own name and message", async () => {
    const e = await caught(
      waveRead(
        "query { a }",
        {},
        deps(() => Promise.reject(new DOMException("timed out", "TimeoutError"))),
      ),
    );
    expect(e.kind).toBe("unreachable");
    expect(e.detail).toMatchObject({ stage: "connect", status: null });
    expect(e.detail?.message).toContain("TimeoutError");
  });
  test("a refusal: the status code and the body", async () => {
    const e = await caught(
      waveRead(
        "query { a }",
        {},
        deps(async () => new Response("token expired", { status: 401 })),
      ),
    );
    expect(e.kind).toBe("no_access");
    expect(e.detail).toEqual({ stage: "http", status: 401, message: "token expired" });
  });
  test("an error inside a 200 answer", async () => {
    const e = await caught(
      waveRead(
        "query { a }",
        {},
        deps(async () => Response.json({ errors: [{ message: "boom" }] })),
      ),
    );
    expect(e.detail).toMatchObject({ stage: "graphql", status: 200 });
    expect(e.detail?.message).toContain("boom");
  });
  test("a missing secret is named, never its value", async () => {
    const e = await caught(
      waveRead("query { a }", {}, { fetch, lovableKey: "k", connectionKey: undefined }),
    );
    expect(e.detail).toEqual({
      stage: "config",
      status: null,
      message: "not set here: WAVEAPPS_API_KEY",
    });
  });
  test("the small check answers yes only for his own business", async () => {
    const answer = (name: string) =>
      deps(async () => Response.json({ data: { business: { name } } }));
    expect(await probeWave("test", answer("Top Elite Auto LLC"))).toBe(true);
    expect(await probeWave("test", answer("Someone Else LLC"))).toBe(false);
  });
});

test("only the live site's reads are noted: a preview that can read Wave must not mark the live site fine", () => {
  expect(notesWaveHealth("topeliteauto.com")).toBe(true);
  expect(notesWaveHealth("www.topeliteauto.com")).toBe(true);
  for (const host of [
    "top-elite-auto.lovable.app",
    "id-preview--abc.lovable.app",
    "localhost",
    null,
  ])
    expect(notesWaveHealth(host)).toBe(false);
});

describe("what he is told", () => {
  test("Today says how long Wave has been unreadable", () => {
    const since = waveSinceLine({
      lastOkAt: "2026-12-10T20:10:00Z",
      failingSince: "2026-12-11T14:00:00Z",
    });
    expect(since).toBe("The last good read was Thu, Dec 10, 3:10 PM.");
    expect(
      todayGaps({ messages: "ok", wave: "failed", start: "ok", waveSince: since })[0],
    ).toEndWith(since);
  });
  test("never read once says so", () =>
    expect(waveSinceLine({ lastOkAt: null, failingSince: "2026-12-13T17:10:00Z" })).toBe(
      "It has not been read once since Sun, Dec 13, 12:10 PM.",
    ));
});
