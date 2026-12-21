// "We chose not to send this" and "this failed to send" must never render the
// same, and the booking check must not doubt rows from before outcomes were
// recorded. Offline: pure logic, a static render and a fake database client.
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { renderToStaticMarkup } from "react-dom/server";
import {
  bookingHolds,
  bookingProblemDetail,
  bookingProblemLine,
  bookingProblems,
  emailState,
  onPurposeNotes,
  shopTextState,
  type BookingOutcomeRow,
} from "../src/lib/owner/booking-health";
import {
  BOOKING_HEALTH_COLUMNS,
  listBookingProblems,
} from "../src/server/owner/booking-health.server";
import { TestModeNote } from "../src/components/owner/TestModeNote";
import { TextsSettingNote } from "../src/components/owner/TextsSettingNote";
import { textsSettingWords } from "../src/lib/owner/texts-setting";
import { TodayView } from "../src/components/owner/TodayView";

const NOW = Date.parse("2026-12-14T15:00:00Z");
/** The save time of the oldest row that has an outcome, as in the real data. */
const SINCE = Date.parse("2026-12-10T23:06:49Z");
const row = (over: Partial<BookingOutcomeRow>): BookingOutcomeRow => ({
  id: "b1",
  created_at: "2026-12-14T12:00:00Z",
  name: "Offline Test",
  phone: "2025550100",
  vehicle: "Test car",
  service: "Full Detail",
  preferred_date: "2026-12-16",
  preferred_time: "10:00 AM",
  crm_synced: true,
  email_sent: true,
  email_failure: null,
  owner_sms_sent: true,
  owner_sms_failure: null,
  delivery_recorded_at: "2026-12-14T12:00:05Z",
  kind: "booking",
  ...over,
});
const FAILURE_WORDS = /didn't send|wasn't emailed|weren't emailed|didn't reach|didn't fully/;

describe("a held-back email is not a failed one", () => {
  for (const reason of ["held back: not_listed", "email held back: not_listed"]) {
    test(`"${reason}" is held, is not counted, and is said plainly`, () => {
      const held = row({ email_sent: false, email_failure: reason });
      expect(emailState(held)).toBe("held");
      expect(bookingProblems([held], NOW, SINCE)).toEqual([]);
      expect(bookingProblemLine(bookingProblems([held], NOW, SINCE))).toBeNull();
      const holds = bookingHolds([held], NOW);
      expect(holds).toHaveLength(1);
      expect(holds[0]?.missedEmail).toBe(false);
      expect(holds[0]?.notes).toEqual([
        "Nothing was emailed to the shop: the shop's address isn't on the test list.",
      ]);
    });
  }

  test("a real email failure is still a failure, and a held one beside it is left out of the tally", () => {
    const rows = [
      row({ id: "held", email_sent: false, email_failure: "held back: not_listed" }),
      row({ id: "broke", email_sent: false, email_failure: "Resend error 503: down" }),
      row({ id: "blank-reason", email_sent: false, email_failure: null }),
    ];
    expect(emailState(rows[1]!)).toBe("failed");
    const problems = bookingProblems(rows, NOW, SINCE);
    expect(problems.map((p) => p.id).sort()).toEqual(["blank-reason", "broke"]);
    expect(bookingProblemLine(problems)).toBe(
      "2 website bookings in the last 7 days weren't emailed to the shop",
    );
    expect(bookingProblemDetail(problems[0]!)).toBe(
      "It's in your CRM, but the email to the shop didn't send.",
    );
    expect(bookingHolds(rows, NOW).map((p) => p.id)).toEqual(["held"]);
  });

  test("a booking that missed the CRM with its email held says each in its own words", () => {
    const both = row({ crm_synced: false, email_sent: false, email_failure: "held back: x" });
    const [p] = bookingProblems([both], NOW, SINCE);
    expect(p).toMatchObject({ missedDiary: true, missedEmail: false });
    expect(bookingProblemDetail(p!)).toBe("Saved, but it isn't in your CRM. Call to sort a time.");
    expect(p!.notes).toEqual(["Nothing was emailed to the shop: the test list held it back."]);
    expect(bookingProblemLine([p!])).toBe(
      "1 website booking in the last 7 days didn't reach your CRM",
    );
  });
});

describe("the text to the shop: switched off, held back and failed are three things", () => {
  const off = row({ owner_sms_sent: false, owner_sms_failure: "switched off" });
  const held = row({ owner_sms_sent: false, owner_sms_failure: "held back: not_listed" });
  const unchecked = row({ owner_sms_sent: false, owner_sms_failure: "held back: unchecked" });
  const failed = row({ owner_sms_sent: false, owner_sms_failure: "rejected (500)" });

  test("each has its own state and its own words", () => {
    expect([off, held, unchecked, failed].map(shopTextState)).toEqual([
      "off",
      "held",
      "held",
      "failed",
    ]);
    expect(shopTextState(row({ owner_sms_sent: null }))).toBe("unrecorded");
    expect(onPurposeNotes(off)).toEqual([
      "No text was sent to you: texts about new bookings are switched off.",
    ]);
    expect(onPurposeNotes(held)).toEqual([
      "No text was sent to you: your number isn't on the test list.",
    ]);
    expect(onPurposeNotes(unchecked)).toEqual([
      "No text was sent to you: your number couldn't be looked up, so it couldn't be checked against the test list.",
    ]);
    expect(onPurposeNotes(failed)).toEqual([]);
  });

  test("switched off and held back are never problems; a failed text is", () => {
    expect(bookingProblems([off, held, unchecked], NOW, SINCE)).toEqual([]);
    const problems = bookingProblems([failed], NOW, SINCE);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({ missedShopText: true, missedEmail: false });
    expect(bookingProblemLine(problems)).toBe(
      "The text to you didn't send for 1 website booking in the last 7 days",
    );
    expect(bookingProblemDetail(problems[0]!)).toBe(
      "It's in your CRM, but the text to you didn't send.",
    );
    expect(bookingHolds([failed], NOW)).toEqual([]);
  });

  test("a quote request, which never sends a text, says nothing about one", () => {
    const quote = row({ kind: "quote", owner_sms_sent: null, owner_sms_failure: null });
    expect(bookingHolds([quote], NOW)).toEqual([]);
    expect(bookingProblems([quote], NOW, SINCE)).toEqual([]);
  });
});

test("no on-purpose sentence uses failure wording, and no failure sentence says it was on purpose", () => {
  const emails: Partial<BookingOutcomeRow>[] = [
    {},
    { email_sent: false, email_failure: "held back: not_listed" },
    { email_sent: false, email_failure: "timed out" },
  ];
  const texts: Partial<BookingOutcomeRow>[] = [
    {},
    { owner_sms_sent: false, owner_sms_failure: "switched off" },
    { owner_sms_sent: false, owner_sms_failure: "held back: no_number" },
    { owner_sms_sent: false, owner_sms_failure: "threw" },
  ];
  for (const crm of [true, false])
    for (const e of emails)
      for (const t of texts) {
        const r = row({ crm_synced: crm, ...e, ...t });
        for (const note of onPurposeNotes(r)) {
          expect(note).not.toMatch(FAILURE_WORDS);
          expect(note).toMatch(/^(Nothing was emailed to the shop|No text was sent to you): /);
        }
        for (const p of bookingProblems([r], NOW, SINCE)) {
          const words = `${bookingProblemLine([p])} ${bookingProblemDetail(p)}`;
          expect(words).toMatch(FAILURE_WORDS);
          expect(words).not.toMatch(/test list|switched off|on purpose/);
          expect(words).not.toMatch(/held back|not_listed|owner_sms|email_failure/);
        }
      }
});

describe("on Today", () => {
  const html = (rows: BookingOutcomeRow[]) =>
    renderToStaticMarkup(
      <TodayView
        allOpen
        needs={[]}
        today={[]}
        bookingProblems={bookingProblems(rows, NOW, SINCE)}
        fetchedAt={NOW}
        status="success"
        offline={false}
        onRefresh={() => undefined}
      />,
    );

  test("held-back and switched-off messages put nothing on Today at all", () => {
    const out = html([
      row({ id: "a", email_sent: false, email_failure: "held back: not_listed" }),
      row({ id: "b", owner_sms_sent: false, owner_sms_failure: "switched off" }),
    ]);
    expect(out).not.toContain("Messages not sent on purpose");
    expect(out).not.toMatch(/On purpose|test list|Test list|held back|See which|approved/);
    expect(out).not.toContain("Bookings that didn&#x27;t come through");
    expect(out).not.toContain("emailed to the shop");
    expect(out).not.toContain("Couldn&#x27;t check");
  });

  test("a real failure still shows in the red section, with the held ones kept apart", () => {
    const out = html([
      row({ id: "a", email_sent: false, email_failure: "held back: not_listed" }),
      row({ id: "b", email_sent: false, email_failure: "Resend error 500" }),
    ]);
    expect(out).toContain('aria-label="Bookings that didn&#x27;t come through"');
    expect(out).toContain("1 website booking in the last 7 days wasn&#x27;t emailed to the shop");
    // The held one beside it adds no card and no count of its own.
    expect(out).not.toMatch(/On purpose|a message wasn&#x27;t sent/);
    expect(out.match(/See which/g)).toHaveLength(1);
  });
});

describe("test mode is told quietly, and never on Today", () => {
  const status = {
    on: true,
    phones: 2,
    emails: 2,
    unreadable: 0,
    refusals: [
      {
        id: "r1",
        kind: "booking_shop_email",
        channel: "email" as const,
        destination: "shop@example.com",
        reason: "not_listed",
        firstAt: "2026-12-14T12:00:00Z",
        lastAt: "2026-12-14T12:00:00Z",
        times: 1,
      },
    ],
  };
  test("Account carries the explanation in plain type: no red, no warning mark", () => {
    const out = renderToStaticMarkup(<TestModeNote status={status} now={NOW} />);
    expect(out).toContain("Test mode is on. No real customer gets a text or a quote");
    expect(out).toContain("1 message was held back in the last 14 days.");
    expect(out).toContain("See which");
    expect(out).not.toMatch(/app-red|app-gold|<svg|role="alert"|approved/);
  });
  test("off with nothing held back draws nothing; a failed read says so", () => {
    expect(
      renderToStaticMarkup(
        <TestModeNote status={{ ...status, on: false, refusals: [] }} now={NOW} />,
      ),
    ).toBe("");
    expect(renderToStaticMarkup(<TestModeNote failed now={NOW} />)).toContain(
      "Couldn&#x27;t check whether test mode is on",
    );
  });
  test("the strip on every screen names it, and Today's files never mention the list", () => {
    const chrome = readFileSync("src/components/owner/AppChrome.tsx", "utf8");
    expect(chrome).toContain("data-test-mode-strip");
    expect(chrome).toContain("TEST_MODE_LABEL");
    for (const f of ["src/components/owner/TodayView.tsx", "src/routes/app.index.tsx"])
      expect(readFileSync(f, "utf8")).not.toMatch(
        /TestModeNote|ownerSendList|send-allowlist|bookingHolds|test list/i,
      );
  });
});

// ---- The booking check itself ----------------------------------------------
type Answer = { data: unknown; error: { message: string } | null };
/** Just enough of the database client: every filter chains, awaiting gives the answer. */
function fakeDb(recent: Answer, first: Answer) {
  const asked: { columns: string; anchor: boolean; or?: string }[] = [];
  const client = {
    from: (table: string) => {
      expect(table).toBe("booking_submissions");
      const q = { columns: "", anchor: false } as (typeof asked)[number];
      asked.push(q);
      const chain: Record<string, unknown> = {
        select: (columns: string) => ((q.columns = columns), chain),
        gte: () => chain,
        or: (filter: string) => ((q.or = filter), chain),
        not: () => ((q.anchor = true), chain),
        order: () => chain,
        limit: () => chain,
        then: (ok: (a: Answer) => unknown) => Promise.resolve(q.anchor ? first : recent).then(ok),
      };
      return chain;
    },
  };
  return { client: client as unknown as SupabaseClient, asked };
}
const ok = (data: unknown): Answer => ({ data, error: null });
const blank = (id: string, created_at: string) =>
  row({
    id,
    created_at,
    crm_synced: null,
    email_sent: null,
    owner_sms_sent: null,
    delivery_recorded_at: null,
  });

describe("the booking check ignores rows from before outcomes were recorded", () => {
  test("blank rows older than the first recorded one are not applicable; with them alone nothing is reported", async () => {
    const { client, asked } = fakeDb(
      ok([
        blank("before-1", "2026-12-09T12:44:45Z"),
        blank("before-2", "2026-12-08T10:00:00Z"),
        row({ id: "fine", created_at: "2026-12-11T10:00:00Z" }),
      ]),
      ok([{ created_at: "2026-12-10T23:06:49Z" }]),
    );
    expect(await listBookingProblems(client, NOW)).toEqual({ problems: [] });
    expect(asked.filter((q) => q.anchor)).toHaveLength(1);
    expect(asked.find((q) => !q.anchor)?.or).toContain("owner_sms_sent.is.false");
  });

  test("the line is where the data puts it: the same blank row after the first recorded one is a fault", async () => {
    const rows = [blank("after", "2026-12-12T10:00:00Z"), blank("before", "2026-12-09T12:44:45Z")];
    const late = await listBookingProblems(
      fakeDb(ok(rows), ok([{ created_at: "2026-12-10T23:06:49Z" }])).client,
      NOW,
    );
    expect(late.problems.map((p) => p.id)).toEqual(["after"]);
    expect(late.problems[0]?.unknown).toBe(true);
    // Had recording begun later, that row would be from before it too.
    const later = await listBookingProblems(
      fakeDb(ok(rows), ok([{ created_at: "2026-12-13T00:00:00Z" }])).client,
      NOW,
    );
    expect(later.problems).toEqual([]);
  });

  test("our own test bookings are left out; a name that is only unusual is a customer whose fault is shown", async () => {
    const failed = (id: string, name: string) =>
      row({ id, name, created_at: "2026-12-12T10:00:00Z", crm_synced: false });
    const out = await listBookingProblems(
      fakeDb(
        ok([failed("ours", "Tester Test"), failed("zz", "ZZ Test"), failed("real", "Maria Test")]),
        ok([{ created_at: "2026-12-10T23:06:49Z" }]),
      ).client,
      NOW,
    );
    expect(out.problems.map((p) => p.id)).toEqual(["real"]);
  });

  test("while no row has ever had an outcome, a blank is never called unverified", async () => {
    const out = await listBookingProblems(
      fakeDb(ok([blank("a", "2026-12-12T10:00:00Z")]), ok([])).client,
      NOW,
    );
    expect(out.problems).toEqual([]);
  });

  for (const which of ["recent", "first"] as const)
    test(`a refused read (${which}) is the one thing that makes the check say it couldn't run`, async () => {
      const refused: Answer = { data: null, error: { message: "permission denied" } };
      const { client } = fakeDb(
        which === "recent" ? refused : ok([]),
        which === "first" ? refused : ok([]),
      );
      await expect(listBookingProblems(client, NOW)).rejects.toThrow("Booking check failed");
    });
});

test("every column the owner app reads from saved bookings has been granted to the owner login", () => {
  // The table is granted column by column. One ungranted column refuses the whole
  // read, which is what kept "Couldn't check…" on Today and hid quote requests.
  const dir = join(import.meta.dir, "..", "drizzle", "migrations");
  const granted = new Set<string>();
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql"))) {
    const sql = readFileSync(join(dir, file), "utf8");
    for (const m of sql.matchAll(
      /GRANT\s+SELECT\s*\(([^)]*)\)\s*ON\s+public\.booking_submissions\s+TO\s+authenticated/gi,
    ))
      for (const c of m[1]!.split(",")) granted.add(c.trim());
  }
  const columns = (list: string) => list.split(",").map((c) => c.trim());
  const quoteReads = readFileSync(
    join(import.meta.dir, "..", "src", "server", "owner", "quote-inquiries.server.ts"),
    "utf8",
  );
  const quoteSelect = /from\("booking_submissions"\)\s*\.select\("([^"]+)"\)/.exec(quoteReads)?.[1];
  expect(quoteSelect).toBeTruthy();
  const needed = [
    ...columns(BOOKING_HEALTH_COLUMNS),
    ...columns(quoteSelect!),
    "kind",
    "status",
    "created_at",
    "delivery_recorded_at",
  ];
  expect(needed.filter((c) => !granted.has(c))).toEqual([]);
});

describe("which texts go on their own is said in Account, as a setting", () => {
  const base = { texts: false, reminders: false, testList: false, shopText: false, nudges: false };
  const all = (s: typeof base) => {
    const w = textsSettingWords(s);
    return [w.customers.lead, ...w.customers.notes, w.shop.lead].join(" ");
  };
  test("off: no customer is texted, and it reads as a setting, not a fault", () => {
    const w = textsSettingWords(base);
    expect(w.customers.lead).toBe(
      "Customers are not texted automatically. That is how the app is set, not something broken.",
    );
    expect(w.customers.rows.map((r) => r.answer)).toEqual(["No", "No", "No", "No"]);
    expect(w.shop.rows.map((r) => r.answer)).toEqual(["No", "No"]);
    expect(all(base)).toContain("don't count on a customer having had a text");
  });
  test("on with test mode: no row says Yes, and it says they start when test mode comes off", () => {
    const w = textsSettingWords({ ...base, texts: true, reminders: true, testList: true });
    expect(w.customers.rows.every((r) => r.answer === "Held by test mode")).toBe(true);
    expect(w.customers.lead).toContain("no real customer gets one yet");
    expect(w.customers.lead).toContain("When test mode comes off, they start going.");
  });
  test("on with no test mode: Yes, reminders only while the check is running", () => {
    const on = textsSettingWords({ ...base, texts: true, reminders: true, shopText: true });
    expect(on.customers.rows.map((r) => r.answer)).toEqual(["Yes", "Yes", "Yes", "Yes"]);
    expect(on.shop.rows.map((r) => r.answer)).toEqual(["Yes", "No"]);
    const stale = textsSettingWords({ ...base, texts: true });
    expect(stale.customers.rows.map((r) => r.answer)).toEqual(["Yes", "Yes", "Yes", "No"]);
    expect(stale.customers.notes.join(" ")).toContain("none are going right now");
  });
  test("every state: plain style, his words, never ours", () => {
    for (const texts of [true, false])
      for (const testList of [true, false])
        for (const reminders of [true, false]) {
          const s = { ...base, texts, testList, reminders };
          expect(all(s)).not.toMatch(/approved|allow-?list|flag|enabled|CRM|error|failed|warning/i);
          const out = renderToStaticMarkup(<TextsSettingNote setting={s} />);
          expect(out).not.toMatch(/app-red|app-gold|<svg|role="alert"/);
        }
    expect(renderToStaticMarkup(<TextsSettingNote />)).toBe("");
  });
});
