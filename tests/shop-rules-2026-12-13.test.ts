// Derrick's answers of 13 Dec 2026, held as rules. Offline: no network, no database.
import { describe, expect, test } from "bun:test";
import {
  BOOKABLE_SERVICES,
  QUOTE_SERVICES,
  findService,
  isQuoteOnly,
  quoteOnlyReason,
} from "../src/lib/services";
import { CLOSED_FLOOR, isClosedDate, toClosedDates } from "../src/lib/closed-dates";
import {
  CLOSED_DAY_MSG,
  SERVICE_DURATION_MINUTES,
  appointmentTitle,
  dateTimeIssues,
  openDays,
  timesFor,
} from "../src/lib/booking-rules";
import { heldBy, type ServiceHold } from "../src/lib/owner/holds";
import { sendBlockers, STATE_TAX_ID, type QuoteLine } from "../src/lib/owner/quotes";
import { applyPriceOption, priceOptions, type StatedPrice } from "../src/lib/owner/price-options";
import { usualLength } from "../src/lib/owner/durations";
import {
  bookingProblemLine,
  bookingProblems,
  type BookingOutcomeRow,
} from "../src/lib/owner/booking-health";
import {
  handleQuoteRequest,
  type QuoteRequestDeps,
} from "../src/server/booking/quote-request.server";

const minutes = (name: string) => findService(name)?.minutes ?? null;

describe("service lengths", () => {
  test("his answers: ceramic 4 hours, tint 2 hours; the known four stay", () => {
    expect(minutes("Ceramic Coating")).toBe(240);
    expect(minutes("Window Tint")).toBe(120);
    expect(minutes("Full Detail")).toBe(180);
    expect(minutes("Interior Detail")).toBe(90);
    expect(minutes("Exterior Detail")).toBe(90);
    expect(minutes("VIP Detail (Top Tier)")).toBe(240);
  });
  test("paint correction has no fixed figure; PPF and wrap are 2 days or more", () => {
    expect(minutes("Paint Correction")).toBeNull();
    expect(findService("Paint Protection Film (PPF)")?.length).toBe("2 days or more");
    expect(findService("Vinyl Wrap")?.length).toBe("2 days or more");
  });
  test("the appointment title carries the new lengths", () => {
    expect(SERVICE_DURATION_MINUTES["Ceramic Coating"]).toBe(240);
    expect(appointmentTitle("Window Tint", "Jane Smith")).toBe(
      "Website request — Window Tint (approx. 2 hrs) — Jane Smith",
    );
  });
  test("confirming reminds him of the usual length and the extra hour for a huge SUV", () => {
    expect(usualLength("Ceramic Coating")).toBe(
      "Ceramic Coating usually takes about 4 hours. Huge SUV: add 1 hour.",
    );
    expect(usualLength("Paint Protection Film")).toContain("2 days or more");
    expect(usualLength("Something else")).toBeNull();
  });
});

describe("direct booking and request-a-quote", () => {
  test("PPF, vinyl wrap and paint correction are quote-only; nothing else is", () => {
    expect(QUOTE_SERVICES.map((s) => s.name).sort()).toEqual([
      "Paint Correction",
      "Paint Protection Film (PPF)",
      "Vinyl Wrap",
    ]);
    for (const s of BOOKABLE_SERVICES)
      expect([s.name, isQuoteOnly(s.name)]).toEqual([s.name, false]);
    expect(isQuoteOnly("Made up")).toBe(false);
  });
  test("the customer is told why, in plain words", () => {
    expect(quoteOnlyReason("Vinyl Wrap")).toContain("takes 2 days or more");
    expect(quoteOnlyReason("Vinyl Wrap")).toContain("can't be booked into a time slot online");
    expect(quoteOnlyReason("Full Detail")).toBe("");
  });
});

function deps(over: Partial<QuoteRequestDeps> = {}) {
  const calls: { url: string; body: Record<string, unknown> }[] = [];
  const rows: Record<string, unknown>[] = [];
  const outcomes: Record<string, unknown>[] = [];
  const d: QuoteRequestDeps = {
    fetch: (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown> });
      if (url.endsWith("/contacts/upsert")) return Response.json({ contact: { id: "c1" } });
      return Response.json({ id: "ok" });
    }) as typeof fetch,
    crmToken: "offline",
    emailKey: "offline",
    newId: () => "00000000-0000-4000-8000-000000000001",
    now: () => new Date("2026-12-14T15:00:00Z"),
    save: async (row) => {
      rows.push(row);
      return true;
    },
    record: async (_id, outcome) => {
      outcomes.push(outcome);
      return true;
    },
    ...over,
  };
  return { d, calls, rows, outcomes };
}
const request = {
  name: "Jamie Example",
  phone: "2025550100",
  email: "offline@example.com",
  vehicle: "2024 Test Truck",
  condition: "Good",
  service: "Vinyl Wrap",
  hearAbout: "",
  notes: "",
  gclid: "",
  marketingConsent: false,
  transactionalConsent: true,
};

describe("a quote request from the website", () => {
  for (const transactionalConsent of [true, false]) {
    for (const marketingConsent of [true, false]) {
      test(`contact consent fields: transactional=${transactionalConsent}, marketing=${marketingConsent}`, async () => {
        const { d, calls } = deps();
        const result = await handleQuoteRequest(
          { ...request, transactionalConsent, marketingConsent },
          d,
        );
        expect(result).toMatchObject({ saved: true, crmSynced: true });
        const upserts = calls.filter((c) => c.url.endsWith("/contacts/upsert"));
        expect(upserts).toHaveLength(1);
        expect(upserts[0]?.body["customFields"]).toEqual([
          { key: "vehicle", field_value: request.vehicle },
          { key: "service_requested", field_value: request.service },
          { key: "transactional_consent", field_value: transactionalConsent ? "Yes" : "No" },
          { key: "marketing_consent", field_value: marketingConsent ? "Yes" : "No" },
        ]);
      });
    }
  }

  test("saves the lead with no date or time, and never creates an appointment or texts anyone", async () => {
    const { d, calls, rows } = deps();
    const result = await handleQuoteRequest(request, d);
    expect(result).toMatchObject({ saved: true, crmSynced: true, emailSent: true });
    expect(rows[0]).toMatchObject({ kind: "quote", preferred_date: "", preferred_time: "" });
    for (const c of calls) {
      expect(c.url).not.toContain("/calendars/");
      expect(c.url).not.toContain("/conversations/");
    }
    expect(calls.map((c) => c.url).sort()).toEqual([
      "https://api.resend.com/emails",
      "https://services.leadconnectorhq.com/contacts/c1/tags",
      "https://services.leadconnectorhq.com/contacts/upsert",
    ]);
    const email = calls.find((c) => c.url.includes("resend"))!;
    expect(email.body["to"]).toEqual(["topeliteauto01@gmail.com"]);
  });
  test("the outcome is written on the row, failures included", async () => {
    const { d, outcomes } = deps({ crmToken: undefined });
    await handleQuoteRequest(request, d);
    expect(outcomes).toHaveLength(1);
    expect(outcomes[0]).toMatchObject({
      crm_synced: false,
      crm_failure: "CRM token not configured",
      email_sent: true,
      delivery_recorded_at: "2026-12-14T15:00:00.000Z",
    });
  });
  test("a failed outcome write is tried once more, and a second failure is reported", async () => {
    let tries = 0;
    const once = deps({ record: async () => ++tries > 1 });
    expect(await handleQuoteRequest(request, once.d)).toMatchObject({ outcomeRecorded: true });
    expect(tries).toBe(2);
    const never = deps({ record: async () => false });
    expect(await handleQuoteRequest(request, never.d)).toMatchObject({
      saved: true,
      outcomeRecorded: false,
    });
  });
  test("nothing is sent anywhere when the row can't be saved", async () => {
    const { d, calls } = deps({ save: async () => false });
    expect(await handleQuoteRequest(request, d)).toEqual({ saved: false });
    expect(calls).toHaveLength(0);
  });
});

describe("closed days", () => {
  const now = new Date("2026-12-14T15:00:00Z");
  const list = toClosedDates([
    { closed_on: "2026-12-25", every_year: true, reason: "Christmas Day" },
    { closed_on: "2027-01-01", every_year: true, reason: "New Year's Day" },
  ]);
  test("Christmas Day and New Year's Day are neither offered nor accepted", () => {
    const days = openDays(21, now, list);
    expect(days).not.toContain("2026-12-25");
    expect(days).not.toContain("2027-01-01");
    expect(timesFor("2026-12-25", now, 240, list)).toEqual([]);
    expect(dateTimeIssues("2026-12-25", "10:00 AM", now, 240, list)).toEqual([
      { path: "date", message: CLOSED_DAY_MSG },
    ]);
    expect(dateTimeIssues("2027-01-01", "10:00 AM", now, 240, list)[0]?.message).toBe(
      CLOSED_DAY_MSG,
    );
  });
  test("24 and 26 December stay bookable unless the list says otherwise", () => {
    const days = openDays(21, now, list);
    expect(days).toContain("2026-12-24");
    expect(days).toContain("2026-12-26");
    const more = [...list, { date: "2026-12-24", everyYear: false, reason: "" }];
    expect(openDays(21, now, more)).not.toContain("2026-12-24");
  });
  test("every-year days hold in later years; one-off days do not", () => {
    expect(isClosedDate("2027-12-25", list)).toBe(true);
    expect(isClosedDate("2027-12-24", [{ date: "2026-12-24", everyYear: false, reason: "" }])).toBe(
      false,
    );
  });
  test("with no list passed, the two holidays are still closed", () => {
    expect(openDays(21, now)).not.toContain("2026-12-25");
    expect(isClosedDate("2027-01-01", CLOSED_FLOOR)).toBe(true);
  });
  test("an emptied list is his call: only Sundays are closed", () => {
    expect(openDays(21, now, [])).toContain("2026-12-25");
  });
});

const pdr: ServiceHold = {
  name: "Paintless Dent Removal",
  matchWords: ["pdr", "dent", "dents", "paintless"],
  reason: "Nobody to do this work right now.",
  onHold: true,
  changedAt: "2026-12-13T00:00:00Z",
};
const line = (name: string, unitCents: number | null = 10000): QuoteLine => ({
  key: "l1",
  productId: null,
  name,
  quantity: 1,
  unitCents,
  source: unitCents === null ? "needed" : "owner",
  taxId: STATE_TAX_ID,
});

describe("paintless dent removal on hold", () => {
  test("any wording of it is caught; other work is not", () => {
    for (const name of ["Paintless Dent Removal", "PDR - door ding", "Dent repair (Car)"])
      expect([name, heldBy(name, [pdr])?.name]).toEqual([name, "Paintless Dent Removal"]);
    for (const name of ["Full Detail (Car)", "Dentist's car detail", "Accident cleanup"])
      expect([name, heldBy(name, [pdr])]).toEqual([name, null]);
  });
  test("a priced dent line still can't be sent, and the reason is said", () => {
    const blockers = sendBlockers([line("PDR - door ding")], "a@example.com", [pdr]);
    expect(blockers).toHaveLength(1);
    expect(blockers[0]).toContain("Paintless Dent Removal is on hold");
    expect(blockers[0]).toContain("Nobody to do this work right now.");
  });
  test("switched back on, it can be quoted again", () => {
    expect(
      sendBlockers([line("PDR - door ding")], "a@example.com", [{ ...pdr, onHold: false }]),
    ).toEqual([]);
  });
});

const stated: StatedPrice[] = [
  {
    label: "5-Year Ceramic Coating",
    appliesTo: "ceramic",
    size: null,
    unitCents: 120000,
    statedOn: "2026-12-13",
  },
  {
    label: "2-Year Ceramic Coating",
    appliesTo: "ceramic",
    size: null,
    unitCents: 95000,
    statedOn: "2026-12-13",
  },
  {
    label: "Powder Coat Rims",
    appliesTo: "powder coat",
    size: null,
    unitCents: 16000,
    statedOn: "2026-12-13",
  },
  {
    label: "Vinyl Wrap",
    appliesTo: "vinyl wrap",
    size: "xl",
    unitCents: 300000,
    statedOn: "2026-12-13",
  },
];
const cents = (name: string, size: "car" | "suv" | "xl") =>
  Object.fromEntries(priceOptions(name, size, stated).map((o) => [o.label, o.cents]));

describe("prices he confirmed", () => {
  test("ceramic: $1,200 for the 5-year and $950 for the 2-year, offered and never auto-filled", () => {
    expect(cents("Ceramic coating (Car)", "car")).toEqual({
      "5-Year Ceramic Coating": 120000,
      "2-Year Ceramic Coating": 95000,
    });
    const before = [line("Ceramic coating (Car)", null)];
    expect(sendBlockers(before, "a@example.com")).toContain("Every line needs a price.");
    const opt = priceOptions("Ceramic coating (Car)", "car", stated)[1]!;
    const after = applyPriceOption(before, "l1", opt);
    expect(after[0]).toMatchObject({
      name: "2-Year Ceramic Coating (Car)",
      unitCents: 95000,
      source: "owner",
      taxId: STATE_TAX_ID,
    });
  });
  test("powder coat rims $160; vinyl wrap $3,000 only for the largest size", () => {
    expect(cents("Powder coat rims", "car")).toEqual({ "Powder Coat Rims": 16000 });
    expect(cents("Vinyl wrap (Large SUV or truck)", "xl")).toEqual({ "Vinyl Wrap": 300000 });
    expect(cents("Vinyl wrap (Car)", "car")).toEqual({});
    expect(cents("Vinyl wrap (SUV)", "suv")).toEqual({});
  });
  test("window tint follows the website's table", () => {
    expect(cents("Window tint (Car)", "car")).toEqual({
      "Full Vehicle Tint · Standard": 30000,
      "Full Vehicle Tint · Carbon": 37500,
      "Full Vehicle Tint · Ceramic": 50000,
      "Windshield Tint · Standard": 16000,
      "Windshield Tint · Carbon": 19000,
      "Windshield Tint · Ceramic": 25000,
      "Front Windows Only · Standard": 10000,
      "Front Windows Only · Carbon": 15000,
      "Front Windows Only · Ceramic": 25000,
    });
  });
});

describe("booking outcomes", () => {
  const now = Date.parse("2026-12-14T15:00:00Z");
  // When outcomes began being written: the save time of the oldest row that has one.
  const SINCE = Date.parse("2026-12-10T23:06:49Z");
  const row = (over: Partial<BookingOutcomeRow>): BookingOutcomeRow => ({
    id: "b1",
    created_at: "2026-12-14T12:00:00Z",
    name: "Jamie Example",
    phone: "2025550100",
    vehicle: "Test car",
    service: "Full Detail",
    preferred_date: "2026-12-16",
    preferred_time: "10:00 AM",
    crm_synced: null,
    email_sent: null,
    delivery_recorded_at: null,
    kind: "booking",
    ...over,
  });
  test("a booking saved since outcomes began, with nothing recorded, is shown as a problem", () => {
    const problems = bookingProblems([row({})], now, SINCE);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({ unknown: true, missedDiary: false, missedEmail: false });
    expect(bookingProblemLine(problems)).toBe(
      "1 website booking in the last 7 days was saved, but we can't tell if it reached you",
    );
  });
  test("one still inside its few minutes of grace is not yet a problem", () => {
    expect(bookingProblems([row({ created_at: "2026-12-14T14:58:00Z" })], now, SINCE)).toEqual([]);
  });
  test("a recorded success is not a problem; a recorded failure still is", () => {
    const ok = row({
      crm_synced: true,
      email_sent: true,
      delivery_recorded_at: "2026-12-14T12:00:05Z",
    });
    expect(bookingProblems([ok], now, SINCE)).toEqual([]);
    const bad = row({
      crm_synced: false,
      email_sent: true,
      delivery_recorded_at: "2026-12-14T12:00:05Z",
    });
    expect(bookingProblems([bad], now, SINCE)[0]).toMatchObject({
      missedDiary: true,
      unknown: false,
    });
  });
  test("rows from before outcomes were recorded are never called failures", () => {
    const old = row({ created_at: new Date(SINCE - 60_000).toISOString() });
    expect(bookingProblems([old], SINCE + 3_600_000, SINCE)).toEqual([]);
    // The same blank row saved after it is a fault, so the line is where the data puts it.
    const later = row({ created_at: new Date(SINCE + 60_000).toISOString() });
    expect(bookingProblems([later], SINCE + 3_600_000, SINCE)).toHaveLength(1);
  });
});

for (const record of [
  { name: "ZZ TEST - DELETE ME" },
  { name: "Jamie Example", phone: "+1 201 452 9152" },
]) {
  test(`test quote request ${JSON.stringify(record)} is saved but sends no shop email`, async () => {
    const { d, calls, rows, outcomes } = deps();
    expect(await handleQuoteRequest({ ...request, ...record }, d)).toMatchObject({
      saved: true,
      emailSent: false,
    });
    expect(rows).toHaveLength(1);
    expect(calls.some((c) => c.url.includes("resend.com"))).toBe(false);
    expect(outcomes[0]?.["email_failure"]).toContain("held back: not a customer");
  });
}
