// Invented demo requests for the preview-only /app/demo screen. Every name,
// phone number and vehicle here is made up. Times are relative to `now`.
import { NUDGE_LABEL, nudgeBody } from "./nudges";
import type { OwnerRequest } from "./types";
import type { BookingProblem } from "./booking-health";
import type { Conversation, Message } from "./inbox";
import { addDays, nyInstant, nyWall, weekday } from "./time";
import { workingMonday } from "./calendar";

const MIN = 60_000;

/**
 * Appointments sit on the half hour, as real ones do. Measured from the last
 * half hour rather than from this second, so two screens opened a minute apart
 * show the same time for the same appointment.
 */
const onTheHalfHour = (now: number) => Math.floor(now / (30 * MIN)) * 30 * MIN;

/** Dense working week: full Monday, empty Tuesday, long+short Wednesday. */
export function makeDemoCalendar(now: number = Date.now()) {
  const monday = workingMonday(nyWall(now).date);
  const item = (
    id: string,
    name: string,
    service: string,
    day: number,
    minutes: number,
    duration: number,
  ): OwnerRequest => ({
    id,
    name,
    service,
    vehicle: "2024 Audi Q5",
    phone: "(555) 010-2200",
    email: "calendar@example.com",
    ...slot(addDays(monday, day), minutes, duration),
    createdAt: new Date(now - 3 * 86400000).toISOString(),
  });
  return {
    monday,
    jobs: [
      item("cal-full", "Adrian Vega", "Full-body paint protection", 0, 570, 420),
      item("cal-long", "Maya Chen", "Ceramic coating", 2, 570, 300),
      item("cal-short", "Leo Bennett", "Maintenance wash", 2, 900, 60),
      item("cal-thu-1", "Nina Brooks", "Interior detail", 3, 570, 120),
      item("cal-thu-2", "Ellis Morgan", "Window tint", 3, 720, 90),
      item("cal-thu-3", "Zara Reed", "Exterior detail", 3, 840, 120),
      item("cal-fri-1", "Noah Cruz", "Paint correction", 4, 570, 240),
      item("cal-fri-2", "Ava Quinn", "Interior detail", 4, 840, 120),
      item("cal-sat-1", "Owen Park", "Full detail", 5, 570, 180),
    ],
    requests: [
      item("cal-asked-1", "Sam Carter", "Window tint", 0, 600, 30),
      item("cal-asked-2", "Robin Hale", "Interior detail", 2, 870, 30),
      item("cal-asked-3", "Alex Flores", "Maintenance wash", 5, 690, 30),
    ],
  };
}

function nextOpenDay(from: string, offset: number): string {
  let d = addDays(from, offset);
  while (weekday(d) === 0) d = addDays(d, 1);
  return d;
}

function slot(date: string, minutes: number, length = 30) {
  const s = nyInstant(date, minutes);
  return {
    startTime: new Date(s).toISOString(),
    endTime: new Date(s + length * MIN).toISOString(),
  };
}

export function makeDemoRequests(now: number = Date.now()): OwnerRequest[] {
  const today = nyWall(now).date;
  let saturday = addDays(today, 1);
  while (weekday(saturday) !== 6) saturday = addDays(saturday, 1);
  const ago = (m: number) => new Date(base - m * MIN).toISOString();
  const base = onTheHalfHour(now);
  return [
    {
      id: "demo-1",
      name: "Maximiliana Wolfeschlegel-Hartenstein",
      service: "Full Detail",
      vehicle: "2021 Audi Q7 — grey",
      phone: "(555) 010-2231",
      email: "demo.customer1@example.com",
      ...slot(nextOpenDay(today, 1), 10 * 60),
      createdAt: ago(40),
    },
    {
      id: "demo-2",
      name: "Theo Brandt",
      service: "Ceramic Coating + Paint Correction + Interior Detail package",
      vehicle: "2019 BMW 540i — black",
      phone: "(555) 010-4410",
      email: "demo.customer2@example.com",
      ...slot(nextOpenDay(today, 2), 13 * 60),
      createdAt: ago(5 * 60),
    },
    {
      id: "demo-3",
      name: "Priya Castellanos",
      service: "Window Tint",
      vehicle: "2023 Honda Accord — white",
      phone: "(555) 010-7782",
      email: null,
      ...slot(nextOpenDay(today, 4), 9 * 60 + 30),
      createdAt: ago(9 * 24 * 60),
    },
    {
      id: "demo-4",
      name: "Marcus Oyelaran",
      service: "Exterior Detail",
      vehicle: "2018 Ford F-150 — blue",
      phone: "(555) 010-9034",
      email: "demo.customer4@example.com",
      ...slot(saturday, 11 * 60 + 30),
      createdAt: ago(26 * 60),
    },
    {
      id: "demo-5",
      name: "Lena Whitfield",
      service: "Not sure yet",
      vehicle: null,
      phone: "(555) 010-3357",
      email: "demo.customer5@example.com",
      ...slot(nextOpenDay(today, 5), 11 * 60),
      createdAt: ago(3 * 24 * 60),
    },
    {
      id: "demo-6",
      name: "Danny Reyes",
      service: "Interior Detail",
      vehicle: "2020 Toyota RAV4 — red",
      phone: "(555) 010-6128",
      email: "demo.customer6@example.com",
      ...slot(nextOpenDay(today, 6), 14 * 60 + 30),
      createdAt: ago(2 * 60),
    },
    {
      id: "demo-7",
      name: "Sofia Lindqvist",
      service: "Interior Detail",
      vehicle: "2022 Kia Telluride — green",
      phone: "(555) 010-5519",
      email: "demo.customer7@example.com",
      startTime: new Date(base - 2 * 60 * MIN).toISOString(),
      endTime: new Date(base - 90 * MIN).toISOString(),
      createdAt: ago(2 * 24 * 60),
    },
    {
      id: "demo-8",
      name: "Jamal Pritchard",
      service: "Full Detail",
      vehicle: "2017 Lexus RX 350 — silver",
      phone: "(555) 010-8846",
      email: "demo.customer8@example.com",
      startTime: new Date(base - 3 * 24 * 60 * MIN).toISOString(),
      endTime: new Date(base - 3 * 24 * 60 * MIN + 30 * MIN).toISOString(),
      createdAt: ago(5 * 24 * 60),
    },
    {
      id: "demo-9",
      name: "Hannah Okafor",
      service: "Exterior Detail",
      vehicle: "2024 Subaru Outback — tan",
      phone: "(555) 010-2702",
      email: "demo.customer9@example.com",
      startTime: new Date(base + 90 * MIN).toISOString(),
      endTime: new Date(base + 120 * MIN).toISOString(),
      createdAt: ago(18 * 60),
      // Example of a double booking: the slot was already taken when she asked.
      clashesWith: [
        {
          id: "demo-clash-1",
          name: "Rafael Mendes",
          service: "Ceramic Coating",
          vehicle: "2022 Tesla Model Y — white",
          startTime: new Date(base + 60 * MIN).toISOString(),
          endTime: new Date(base + 300 * MIN).toISOString(),
          confirmed: true,
        },
      ],
    },
  ];
}

/** Confirmed jobs for today: one finished, one in progress, one later. */
/** Example bookings that were saved but did not fully come through. */
export function makeDemoBookingProblems(now: number = Date.now()): BookingProblem[] {
  const today = nyWall(now).date;
  return [
    {
      id: "demo-problem-1",
      name: "Noor Haddad",
      phone: "(555) 010-4471",
      vehicle: "2020 Mazda CX-5 — blue",
      service: "Full Detail",
      date: nextOpenDay(today, 3),
      time: "10:30 AM",
      createdAt: new Date(now - 5 * 60 * MIN).toISOString(),
      missedDiary: true,
      missedEmail: false,
      missedShopText: false,
      notes: [],
      unknown: false,
      quote: false,
    },
    {
      id: "demo-problem-2",
      name: "Gideon Achterberg",
      phone: "(555) 010-9920",
      vehicle: "2016 Jeep Wrangler — black",
      service: "Window Tint",
      date: nextOpenDay(today, 4),
      time: "1:00 PM",
      createdAt: new Date(now - 2 * 24 * 60 * MIN).toISOString(),
      missedDiary: true,
      missedEmail: true,
      missedShopText: false,
      notes: [],
      unknown: false,
      quote: false,
    },
  ];
}

/** Example booking whose messages were left unsent on purpose: a choice, not a fault. */
export function makeDemoBookingHolds(now: number = Date.now()): BookingProblem[] {
  return [
    {
      id: "demo-hold-1",
      name: "Priya Raman",
      phone: "(555) 010-3318",
      vehicle: "2022 Honda Pilot — silver",
      service: "Interior Detail",
      date: nextOpenDay(nyWall(now).date, 2),
      time: "9:30 AM",
      createdAt: new Date(now - 3 * 60 * MIN).toISOString(),
      missedDiary: false,
      missedEmail: false,
      missedShopText: false,
      notes: [
        "Nothing was emailed to the shop: the shop's address isn't on the test list.",
        "No text was sent to you: texts about new bookings are switched off.",
      ],
      unknown: false,
      quote: false,
    },
  ];
}

export function makeDemoJobs(now: number = Date.now()): OwnerRequest[] {
  const base = onTheHalfHour(now);
  const job = (
    id: string,
    name: string,
    service: string,
    vehicle: string | null,
    phone: string,
    startMin: number,
    endMin: number,
  ): OwnerRequest => ({
    id,
    name,
    service,
    vehicle,
    phone,
    startTime: new Date(base + startMin * MIN).toISOString(),
    endTime: new Date(base + endMin * MIN).toISOString(),
    createdAt: null,
  });
  return [
    job(
      "demo-job-1",
      "Grace Albright",
      "Exterior Detail",
      "2016 Mazda CX-5 — red",
      "(555) 010-1184",
      -240,
      -120,
    ),
    job(
      "demo-job-2",
      "Owen Delacroix",
      "Full Detail",
      "2022 Chevy Tahoe — black",
      "(555) 010-6650",
      -60,
      90,
    ),
    job("demo-job-3", "Ines Marchetti", "Window Tint", null, "(555) 010-4093", 180, 300),
  ];
}

// ---- Quotes (invented) -----------------------------------------------------
import type { Inquiry, SentQuote } from "./quotes";

export function makeDemoInquiries(now: number = Date.now()): Inquiry[] {
  const ago = (m: number) => new Date(now - m * MIN).toISOString();
  return [
    {
      id: "q-in-1",
      name: "Priya Castellano",
      email: "priya.c@example.com",
      phone: "(555) 010-4410",
      service: "Full Detail",
      vehicle: "2022 Chevrolet Tahoe — black",
      receivedAt: ago(25),
      source: "website",
    },
    {
      id: "q-in-2",
      name: "Ingrid Okonkwo-Lindqvist",
      email: "ingrid.ol@example.com",
      phone: null,
      service: "Paint Protection Film (PPF)",
      vehicle: "2024 Porsche Macan",
      receivedAt: ago(60 * 3),
      source: "message",
    },
    {
      id: "q-in-3",
      name: "Jonah Whitfield",
      email: "jonah.w@example.com",
      phone: "(555) 010-7782",
      service: "Interior Detail + Ceramic Coating",
      vehicle: "2019 Honda Civic",
      receivedAt: ago(60 * 26),
      source: "website",
    },
    {
      id: "q-in-4",
      name: "Sam Reyes",
      email: null,
      phone: "(555) 010-3309",
      service: "Not sure — recommend something",
      vehicle: null,
      receivedAt: ago(60 * 50),
      source: "website",
    },
  ];
}

export function makeDemoQuotes(now: number = Date.now()): SentQuote[] {
  const at = (days: number) => new Date(now - days * 86_400_000).toISOString();
  const due = (days: number) => new Date(now + days * 86_400_000).toISOString().slice(0, 10);
  const quotes: SentQuote[] = [
    {
      id: "q-s-1",
      number: "E-D101",
      customer: "Marcus Delacroix",
      email: "m.delacroix@example.com",
      service: "Full Detail",
      totalCents: 40518,
      dueDate: due(20),
      events: [
        { type: "sent", at: at(4) },
        { type: "viewed", at: at(3.5) },
        { type: "accepted", at: at(0.2) },
      ],
    },
    {
      id: "q-s-2",
      number: "E-D102",
      customer: "Hana Kobayashi",
      email: "hana.k@example.com",
      service: "Exterior Detail",
      totalCents: 24524,
      dueDate: due(12),
      events: [
        { type: "sent", at: at(5) },
        { type: "viewed", at: at(4.8) },
      ],
    },
    {
      id: "q-s-3",
      number: "E-D103",
      customer: "Ollie Brennan",
      email: "ollie.b@example.com",
      service: "Vinyl Wrap",
      totalCents: 383218,
      dueDate: due(25),
      events: [{ type: "sent", at: at(0.1) }],
    },
    {
      id: "q-s-4",
      number: "E-D104",
      customer: "Fatima Zahra",
      email: "fatima.z@example.com",
      service: "Window Tint",
      totalCents: 61306,
      dueDate: due(18),
      events: [
        { type: "sent", at: at(1) },
        { type: "viewed", at: at(0.4) },
      ],
    },
    {
      id: "q-s-5",
      number: "E-D105",
      customer: "Dmitri Hale",
      email: "dmitri.h@example.com",
      service: "Paint Correction",
      totalCents: 103959,
      dueDate: due(-2),
      events: [
        { type: "sent", at: at(32) },
        { type: "viewed", at: at(30) },
        { type: "expired", at: at(2) },
      ],
    },
    {
      id: "q-s-6",
      number: "E-D106",
      customer: "Grace Okafor",
      email: "grace.o@example.com",
      service: "Interior Detail",
      totalCents: 21318,
      dueDate: due(10),
      events: [
        { type: "sent", at: at(6) },
        { type: "accepted", at: at(2) },
        { type: "invoiced", at: at(1) },
      ],
    },
  ];
  const details: Record<string, { vehicle: string; phone: string }> = {
    "q-s-1": { vehicle: "2022 Chevrolet Tahoe — black", phone: "(555) 010-1010" },
    "q-s-2": { vehicle: "2021 Toyota RAV4 — silver", phone: "(555) 010-6604" },
    "q-s-3": { vehicle: "2020 Ford F-150 — blue", phone: "(555) 010-1020" },
    "q-s-4": { vehicle: "2019 Honda Civic — white", phone: "(555) 010-1040" },
    "q-s-5": { vehicle: "2024 Porsche Macan — grey", phone: "(555) 010-1050" },
    "q-s-6": { vehicle: "2022 Kia Telluride — green", phone: "(555) 010-1060" },
  };
  return quotes.map((q) => ({ ...q, ...details[q.id] }));
}

/** Invented payments for the Money demo. */
export function makeDemoPayments(now: number = Date.now()): Payment[] {
  const at = (days: number) => new Date(now - days * 86_400_000).toISOString();
  return [
    { id: "p-1", amountCents: 21318, at: at(0.5) },
    { id: "p-2", amountCents: 18650, at: at(1.5) },
    { id: "p-4", amountCents: 31200, at: at(9) },
    { id: "p-3", amountCents: 9500, at: at(40) },
  ];
}

import type { SavedDraft } from "./quote-drafts";
import type { Payment } from "./money";
import { STATE_TAX_ID } from "./quotes";

/** A part-priced PPF draft he left 20 minutes ago, to show a restored draft. */
export function makeDemoDrafts(now: number = Date.now()): SavedDraft[] {
  return [
    {
      inquiryId: "q-in-2",
      size: "suv",
      updatedAt: new Date(now - 20 * MIN).toISOString(),
      lines: [
        {
          key: "l1",
          productId: null,
          name: "Paint protection film (SUV)",
          quantity: 1,
          unitCents: 450000,
          source: "owner",
          taxId: STATE_TAX_ID,
        },
        {
          key: "l2",
          productId: null,
          name: "Headlights PPF",
          quantity: 2,
          unitCents: 15000,
          source: "owner",
          taxId: STATE_TAX_ID,
        },
        {
          key: "l3",
          productId: null,
          name: "Door cups",
          quantity: 4,
          unitCents: null,
          source: "needed",
          taxId: STATE_TAX_ID,
        },
      ],
    },
  ];
}

// ---- Inbox -----------------------------------------------------------------

/** Invented conversations: answered, waiting 20 minutes, waiting two days, and one with a quote open. */
export function makeDemoConversations(now: number = Date.now()): Conversation[] {
  const ago = (m: number) => new Date(now - m * MIN).toISOString();
  return [
    {
      id: "c-wait-20",
      contactId: "dc-1",
      name: "Sofia Marquez",
      phone: "(555) 010-3321",
      vehicle: "2022 Kia Telluride — green",
      email: "sofia.m@example.com",
      preview: "Hi, do you have anything open Saturday morning for an interior clean?",
      lastAt: ago(20),
      lastDirection: "inbound",
    },
    {
      id: "c-quote",
      contactId: "dc-2",
      name: "Hana Kobayashi",
      phone: "(555) 010-6604",
      vehicle: "2021 Toyota RAV4 — silver",
      email: "hana.k@example.com",
      preview: "Got the quote, thanks. Does that price include the wheels?",
      lastAt: ago(95),
      lastDirection: "inbound",
    },
    {
      id: "c-answered",
      contactId: "dc-3",
      name: "Darnell Price",
      phone: "(555) 010-8815",
      vehicle: "2018 Toyota Camry — black",
      email: "darnell.p@example.com",
      preview: "Yes, Thursday at 10 works. See you then.",
      lastAt: ago(60 * 3),
      lastDirection: "outbound",
    },
    {
      id: "c-wait-2d",
      contactId: "dc-4",
      name: "Trevor Banks",
      phone: "(555) 010-2290",
      vehicle: "2021 Ford F-150 — blue",
      email: null,
      preview: "How much for ceramic coating on a 2021 F-150?",
      lastAt: ago(60 * 48),
      lastDirection: "inbound",
    },
  ];
}

export function makeDemoThreads(now: number = Date.now()): Record<string, Message[]> {
  const ago = (m: number) => new Date(now - m * MIN).toISOString();
  const m = (id: string, direction: Message["direction"], body: string, min: number): Message => ({
    id,
    direction,
    body,
    at: ago(min),
  });
  return {
    "c-wait-20": [
      m(
        "s1",
        "inbound",
        "Hi, do you have anything open Saturday morning for an interior clean?",
        20,
      ),
    ],
    "c-quote": [
      m("h1", "inbound", "Hi, could you quote an exterior detail on my RAV4?", 60 * 24 * 6),
      m("h2", "outbound", "Sure — I've sent the quote to your email.", 60 * 24 * 5),
      m("h3", "inbound", "Got the quote, thanks. Does that price include the wheels?", 95),
    ],
    "c-answered": [
      m("d1", "inbound", "Can I bring the Camry in this week?", 60 * 5),
      m("d2", "outbound", "Thursday at 10 is open — does that suit?", 60 * 4),
      m("d3", "inbound", "Perfect.", 60 * 3 + 20),
      m("d4", "outbound", "Yes, Thursday at 10 works. See you then.", 60 * 3),
    ],
    "c-wait-2d": [m("t1", "inbound", "How much for ceramic coating on a 2021 F-150?", 60 * 48)],
  };
}

import type { SentActivity } from "./activity";
import {
  customerMessage,
  MESSAGE_KIND_LABEL,
  whenFromInstant,
  type BookingKind,
} from "@/lib/messaging/customer-messages";

/** Exact outbound texts already present in the invented threads. */
export function makeDemoSentActivity(now: number = Date.now()): SentActivity[] {
  const threads = makeDemoThreads(now);
  const people: Record<string, { name: string; phone: string }> = {
    "c-quote": { name: "Hana Kobayashi", phone: "(555) 010-6604" },
    "c-answered": { name: "Darnell Price", phone: "(555) 010-8815" },
  };
  const HOUR = 3_600_000;
  const text = (
    id: string,
    kind: BookingKind,
    name: string,
    phone: string,
    service: string,
    startInHours: number,
    agoHours: number,
    extra: Partial<SentActivity> = {},
  ): SentActivity => ({
    id,
    kind: "text",
    label: MESSAGE_KIND_LABEL[kind],
    automatic: kind !== "confirmed" && kind !== "rescheduled" && kind !== "declined",
    outcome: "sent",
    recipientName: name,
    recipientDetail: phone,
    body: customerMessage(kind, {
      name,
      service,
      vehicle: "2022 Audi Q5",
      when: whenFromInstant(now + startInHours * HOUR),
      ...(kind === "confirmed" ? { length: { kind: "hours" as const, hours: 4 } } : {}),
    }),
    sentAt: new Date(now - agoHours * HOUR).toISOString(),
    ...extra,
  });
  // Invented examples of the booking texts, including one that didn't go.
  const texts: SentActivity[] = [
    text("demo-text-1", "reminder_morning", "Marcus Bell", "(555) 010-2231", "Full Detail", 2, 1),
    text("demo-text-2", "confirmed", "Marcus Bell", "(555) 010-2231", "Full Detail", 2, 26),
    text("demo-text-3", "received", "Priya Castellano", "(555) 010-4410", "Ceramic Coating", 70, 5),
    text("demo-text-4", "rescheduled", "Owen Achebe", "(555) 010-7702", "Window Tint", 50, 30, {
      outcome: "failed",
    }),
  ];
  // Invented examples of the texts the app sends to the owner himself.
  const start = now + 20 * HOUR;
  const toOwner: SentActivity[] = [
    {
      id: "demo-nudge-1",
      kind: "nudge",
      label: NUDGE_LABEL.request_day_before,
      automatic: true,
      outcome: "sent",
      recipientName: "Priya Castellano",
      recipientDetail: null,
      body: nudgeBody.request_day_before(
        {
          id: "demo-x",
          name: "Priya Castellano",
          service: "Ceramic Coating",
          phone: "(555) 010-4410",
          startTime: new Date(start).toISOString(),
          createdAt: null,
        },
        now - 2 * HOUR,
      ),
      sentAt: new Date(now - 2 * HOUR).toISOString(),
    },
  ];
  return [...toOwner, ...texts, ...fromThreads(threads, people)];
}

function fromThreads(
  threads: ReturnType<typeof makeDemoThreads>,
  people: Record<string, { name: string; phone: string }>,
): SentActivity[] {
  return Object.entries(threads).flatMap(([conversationId, messages]) => {
    const person = people[conversationId];
    if (!person) return [];
    return messages
      .filter((message) => message.direction === "outbound")
      .map((message) => ({
        id: `sent-${message.id}`,
        kind: "reply" as const,
        recipientName: person.name,
        recipientDetail: person.phone,
        body: message.body,
        sentAt: message.at,
      }));
  });
}

// Shop settings for the demo: the same shape and wording the real tables hold.
import type { ClosedDate } from "@/lib/closed-dates";
import type { ServiceHold } from "./holds";
import type { StatedPrice } from "./price-options";

export const DEMO_HOLDS: ServiceHold[] = [
  {
    name: "Paintless Dent Removal",
    matchWords: ["pdr", "dent", "dents", "paintless"],
    reason: "Nobody to do this work right now. You're looking for a new person.",
    onHold: true,
    changedAt: "2026-12-13T15:00:00Z",
  },
];
export const DEMO_CLOSED: ClosedDate[] = [
  { date: "2026-12-25", everyYear: true, reason: "Christmas Day" },
  { date: "2027-01-01", everyYear: true, reason: "New Year's Day" },
];
export const DEMO_STATED_PRICES: StatedPrice[] = [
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
