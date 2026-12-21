// Rules found by reading the shop's real records: an automatic notice is not an
// answer, the shop's own records are not customers, quotes gone quiet are not
// "waiting on you", nothing is said about a car that isn't known, a label is
// not a first name, and a payment method with no account says so.
// Offline: the CRM is a stub and nothing here can reach a network.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import {
  normalizeConversation,
  normalizeMessage,
  previewLead,
  readableText,
  sortConversations,
  standingFromThread,
  standingLine,
  unansweredSince,
  waitingMinutes,
  type Conversation,
} from "../src/lib/owner/inbox";
import { NOT_CUSTOMERS, customersOnly, notCustomer } from "../src/lib/owner/not-customers";
import { calledAs, looksLikePerson } from "../src/lib/owner/names";
import { accountUnsetNote } from "../src/lib/owner/jobs";
import { todayWorkItems } from "../src/lib/owner/today-work";
import { listConversations } from "../src/server/owner/inbox.server";
import { customerEvents } from "../src/server/owner/requests.server";
import type { Crm, CrmEvent } from "../src/server/owner/crm.server";
import { InboxView } from "../src/components/owner/InboxView";
import { TodayView } from "../src/components/owner/TodayView";

const NOW = Date.parse("2026-12-10T18:00:00Z");
const ago = (days: number) => new Date(NOW - days * 86_400_000).toISOString();
const sms = (direction: "inbound" | "outbound", days: number, extra: object = {}) => ({
  id: `m${days}${direction}`,
  messageType: "TYPE_SMS",
  direction,
  body: "text",
  dateAdded: ago(days),
  source: "app",
  ...extra,
});
const notice = (days: number) => ({
  id: `n${days}`,
  messageType: "TYPE_EMAIL",
  direction: "outbound",
  body: "We have not confirmed your time yet",
  dateAdded: ago(days),
  source: "workflow",
  userId: "someone", // the CRM stamps a user on automatic mail too; it is not proof of a person
});
const request = (days: number, id = "appt1") => ({
  id: `a${days}`,
  messageType: "TYPE_ACTIVITY_APPOINTMENT",
  direction: "outbound",
  body: "Website request — Full Detail — Jane Smith",
  dateAdded: ago(days),
  activity: { data: { id } },
});
const open = () => "open" as const;

describe("an automatic notice is not an answer", () => {
  test("she wrote, an automatic notice went out: she is still waiting, from when she wrote", () => {
    const s = standingFromThread([sms("inbound", 9), notice(8.9), notice(8)], open);
    expect(s).toEqual({ state: "waiting", ask: "wrote", askedAt: ago(9), notice: true });
  });
  test("only a delivered message a person sent answers her", () => {
    expect(standingFromThread([sms("inbound", 9), sms("outbound", 8)], open).state).toBe(
      "answered",
    );
    expect(
      standingFromThread([sms("inbound", 9), sms("outbound", 8, { status: "failed" })], open).state,
    ).toBe("waiting");
    // She writes again after his reply: waiting again, from the new message.
    const again = standingFromThread(
      [sms("inbound", 9), sms("outbound", 8), sms("inbound", 2), notice(1)],
      open,
    );
    expect(again).toMatchObject({ state: "waiting", askedAt: ago(2), notice: true });
  });
  test("a text that failed to send is not an answer, and is not called his reply", () => {
    const s = standingFromThread([sms("outbound", 30, { status: "failed" })], open);
    expect(s).toEqual({
      state: "automatic",
      ask: null,
      askedAt: null,
      notice: false,
      undelivered: true,
    });
    const c: Conversation = {
      id: "f",
      contactId: "f",
      name: "Jane Smith",
      phone: null,
      email: null,
      preview: "Hi Jane",
      lastAt: ago(30),
      lastDirection: "outbound",
      lastAutomatic: false,
      standing: s,
    };
    expect(previewLead(c)).toBe("Not delivered: ");
    expect(standingLine(c)).toBe(
      "A text to them was not delivered. Nothing from the customer is here, and no one has reached them.",
    );
  });
  test("a website request that only automatic notices followed is waiting while it is still open", () => {
    const thread = [request(9), notice(9), notice(8)];
    expect(standingFromThread(thread, open)).toEqual({
      state: "waiting",
      ask: "requested",
      askedAt: ago(9),
      notice: true,
    });
    // Not being able to check the request is not proof it was handled.
    expect(standingFromThread(thread, () => "unknown").state).toBe("waiting");
  });
  test("a request that was booked or is gone is not waiting, and is never called answered", () => {
    const thread = [request(9), notice(9)];
    for (const fate of ["booked", "gone"] as const) {
      const s = standingFromThread(thread, () => fate);
      expect(s).toMatchObject({ state: "automatic", request: fate });
    }
  });
  test("nothing from the customer at all: automatic only, neither waiting nor answered", () => {
    expect(standingFromThread([notice(55), notice(54)], open)).toMatchObject({
      state: "automatic",
      ask: null,
    });
  });
  test("the list alone never calls an automatic last message his reply", () => {
    const raw = {
      id: "c1",
      contactId: "k1",
      fullName: "Jane Smith",
      phone: "+19085550100",
      lastMessageDate: Date.parse(ago(1)),
      lastMessageType: "TYPE_EMAIL",
      lastMessageDirection: "outbound",
      lastOutboundMessageAction: "automated",
      lastMessageBody:
        "We have not confirmed your time yet ![logo](https://cdn.example.com/a/b/logo.png) call us https://example.com/x",
    };
    const c = normalizeConversation(raw)!;
    expect(c.standing?.state).toBe("automatic");
    expect(previewLead(c)).toBe("Automatic notice: ");
    expect(c.preview).toBe("We have not confirmed your time yet call us");
    const manual = normalizeConversation({ ...raw, lastOutboundMessageAction: "manual" })!;
    expect(manual.standing?.state).toBe("answered");
    expect(previewLead(manual)).toBe("You: ");
  });
  test("a web address never lands in a preview or a message", () => {
    expect(readableText("See [our site](https://x.example/y) or www.example.com/z now")).toBe(
      "See our site or now",
    );
    const m = normalizeMessage({
      ...notice(1),
      body: "Line one\nhttps://img.example/a.png\nLine two",
    });
    expect(m?.body).toBe("Line one\n\nLine two");
    expect(m?.automatic).toBe(true);
  });

  const conv = (
    id: string,
    standing: Conversation["standing"],
    lastDays: number,
  ): Conversation => ({
    id,
    contactId: id,
    name: `Person ${id}`,
    phone: null,
    email: null,
    preview: "We have not confirmed your time yet",
    lastAt: ago(lastDays),
    lastDirection: "outbound",
    lastAutomatic: true,
    ...(standing ? { standing } : {}),
  });
  const asked = conv(
    "asked",
    { state: "waiting", ask: "requested", askedAt: ago(9), notice: true },
    8,
  );
  const wrote = conv("wrote", { state: "waiting", ask: "wrote", askedAt: ago(2), notice: true }, 1);
  const auto = conv("auto", { state: "automatic", ask: null, askedAt: null, notice: true }, 55);
  const done: Conversation = {
    ...conv("done", { state: "answered", ask: "wrote", askedAt: ago(4), notice: false }, 3),
    lastAutomatic: false,
  };

  test("waiting is measured from what the customer did, longest wait first", () => {
    expect(waitingMinutes(asked, NOW)).toBe(9 * 1440);
    expect(waitingMinutes(auto, NOW)).toBeNull();
    expect(sortConversations([done, auto, wrote, asked]).map((c) => c.id)).toEqual([
      "asked",
      "wrote",
      "auto",
      "done",
    ]);
  });
  test("each row says what happened, and Answered is written only over a person's reply", () => {
    expect(standingLine(asked)).toBe(
      "They asked for a time on the website · only an automatic notice went out, no one has replied",
    );
    expect(standingLine(wrote)).toBe(
      "They wrote to you · only an automatic notice went out, no one has replied",
    );
    expect(standingLine(auto)).toBe(
      "Only an automatic notice went out. Nothing from the customer is here, and no one has reached them.",
    );
    expect(standingLine(done)).toBeNull();
    const html = renderToStaticMarkup(
      <InboxView
        conversations={[asked, wrote, auto, done]}
        now={NOW}
        openQuotes={[]}
        actions={{
          loadThread: async () => ({ access: "ok", messages: [] }),
          sendReply: async () => ({ sent: false, reason: "disabled" }),
        }}
        offline={false}
        sendingEnabled={false}
      />,
    );
    expect(html).toContain("4 conversations · 2 waiting for a reply");
    const rows = html.split("<li").slice(1);
    expect(rows).toHaveLength(4);
    for (const row of rows.slice(0, 3)) {
      expect(row).not.toContain("Answered");
      expect(row).not.toContain("You: ");
      expect(row).toContain("Automatic notice: ");
    }
    expect(rows[3]).toContain("Answered");
  });
  test("Today counts someone who wrote, but a website request only once, as the request", () => {
    expect(unansweredSince(wrote)).toBe(ago(2));
    expect(unansweredSince(asked)).toBeNull();
    const items = todayWorkItems(
      {
        requests: [],
        conversations: [asked, wrote, auto, done],
        inquiries: [],
        quotes: [],
        startedAt: null,
      },
      NOW,
    );
    expect(items.map((i) => i.id)).toEqual(["wrote"]);
    expect(items[0]?.at).toBe(ago(2));
  });
  test("the reader opens only the threads the list cannot explain, and never sends", async () => {
    const opened: string[] = [];
    const crm = {
      async searchConversations() {
        const base = { lastMessageType: "TYPE_EMAIL", lastMessageDirection: "outbound" };
        return [
          {
            ...base,
            id: "a",
            contactId: "ka",
            fullName: "Ann Lee",
            lastMessageDate: Date.parse(ago(8)),
            lastOutboundMessageAction: "automated",
          },
          {
            ...base,
            id: "m",
            contactId: "km",
            fullName: "Max Roe",
            lastMessageDate: Date.parse(ago(3)),
            lastOutboundMessageAction: "manual",
          },
          {
            ...base,
            id: "s",
            contactId: NOT_CUSTOMERS.contactIds[0],
            fullName: "The Shop",
            lastMessageDate: Date.parse(ago(1)),
            lastOutboundMessageAction: "automated",
          },
        ];
      },
      async listMessages(id: string) {
        opened.push(id);
        return [request(9), notice(8)];
      },
      async listEvents(): Promise<CrmEvent[]> {
        return [{ id: "appt1", appointmentStatus: "new", startTime: ago(-2), endTime: ago(-2) }];
      },
    } as unknown as Crm;
    const list = await listConversations(crm, NOW);
    // Never the shop's own contact; automatic ones first.
    expect(opened).toEqual(["a", "m"]);
    expect(list.map((c) => [c.id, c.standing?.state, c.standing?.ask])).toEqual([
      ["a", "waiting", "requested"],
      ["m", "waiting", "requested"],
    ]);
  });
});

describe("the shop's own records are not customers", () => {
  test("the shop's contact, its numbers and its addresses are left out however they are written", () => {
    expect(notCustomer({ contactId: NOT_CUSTOMERS.contactIds[0] })).toBe(true);
    for (const phone of [
      "+1 (908) 293-3934",
      "908.293.3934",
      "(908) 341-0202",
      "19083410202",
      "201-452-9152",
      "+1 201 452 9152",
      "908-875-8693",
      "(908) 875 8693",
    ])
      expect({ phone, ours: notCustomer({ name: "Jane Smith", phone }) }).toEqual({
        phone,
        ours: true,
      });
    for (const email of [
      "topeliteautomarketing@gmail.com",
      "  TopEliteAutoMarketing@Gmail.com ",
      "top.elite.auto.marketing@gmail.com",
      "topeliteautomarketing+form@gmail.com",
      "topeliteauto01@gmail.com",
      "derrick@topeliteauto.com",
      "DerrickGoode@gmail.com",
      "omar@priklpay.com",
      "omar+test@priklpay.com",
    ])
      expect({ email, ours: notCustomer({ name: "Jane Smith", email }) }).toEqual({
        email,
        ours: true,
      });
    // A record with no name is labelled with its address or number: still ours.
    expect(notCustomer({ name: "topeliteautomarketing@gmail.com" })).toBe(true);
    expect(notCustomer({ name: "+1 908-293-3934" })).toBe(true);
    expect(
      customersOnly([
        { name: "Jane Smith", email: "jane@example.com" },
        { name: "Jane Smith", email: "omar@priklpay.com" },
      ]),
    ).toHaveLength(1);
  });
  test("a name or title that can only be a test is left out", () => {
    for (const name of [
      "Zz Test Omar (blend)",
      "ZZ API Shape Test",
      "ZZ TEST - DELETE ME",
      "Tester",
      "Test Test",
      "test customer",
    ])
      expect({ name, ours: notCustomer({ name }) }).toEqual({ name, ours: true });
    for (const title of ["SYNC TEST — IGNORE", "API SHAPE TEST — DO NOT BOOK", "ZZ block"])
      expect({ title, ours: notCustomer({ title }) }).toEqual({ title, ours: true });
  });
  test("a real customer is never left out: the word test in a name or title decides nothing", () => {
    for (const name of [
      "Jane Smith",
      "Esteban Ruiz",
      "Tess Contest",
      "Lizzy Zane",
      "Maria Test",
      "Test Valley Motors",
      "Tester Mac",
      "Road Test Motors",
    ])
      expect({
        name,
        ours: notCustomer({
          name,
          phone: "908-555-0100",
          email: "x@example.com",
          contactId: "real",
        }),
      }).toEqual({ name, ours: false });
    for (const title of [
      "Website request — Full Detail — Maria Test",
      "Test Valley Motors — fleet wash",
      "Road test after ceramic",
      "Ignore the gate code, park out front",
    ])
      expect({ title, ours: notCustomer({ title }) }).toEqual({ title, ours: false });
    // Someone else's address or number that only looks like ours.
    for (const email of [
      "derrick@gmail.com",
      "omar@example.com",
      "topeliteauto@gmail.com",
      "derrick.goode@yahoo.com",
      "omar.x@priklpay.com",
    ])
      expect({ email, ours: notCustomer({ name: "Jane Smith", email }) }).toEqual({
        email,
        ours: false,
      });
    expect(notCustomer({ name: "Jane Smith", phone: "908-293-3935" })).toBe(false);
    expect(customersOnly([{ name: "Jane Smith" }, { name: "Tester" }])).toHaveLength(1);
  });
  test("an appointment is judged by the name in its title as well as its contact", () => {
    const ev = (title: string, contactId = "real"): CrmEvent => ({
      id: title,
      title,
      contactId,
      startTime: ago(0),
      endTime: ago(0),
    });
    const kept = customerEvents([
      ev("Website request — Full Detail — Jane Smith"),
      ev("Website request — Full Detail — Maria Test"),
      ev("Website request — Full Detail — Tester"),
      ev("Website request — Full Detail — Zz Test Omar"),
      ev("Website request — Interior — Someone", NOT_CUSTOMERS.contactIds[0]),
      ev("API SHAPE TEST — DO NOT BOOK"),
    ]);
    expect(kept.map((e) => e.title)).toEqual([
      "Website request — Full Detail — Jane Smith",
      "Website request — Full Detail — Maria Test",
    ]);
  });
  test("there is one rule: no looser name test, and every list asks again once the contact is read", () => {
    const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
    const list = read("src/lib/owner/not-customers.ts");
    expect(list.match(/^export function /gm)).toHaveLength(2);
    // No pattern anywhere in the list is the bare word "test".
    for (const p of [...NOT_CUSTOMERS.names, ...NOT_CUSTOMERS.titles])
      expect({ p: String(p), hidesMaria: p.test("Maria Test") }).toEqual({
        p: String(p),
        hidesMaria: false,
      });
    const requests = read("src/server/owner/requests.server.ts");
    for (const fn of ["listRequests", "listToday"]) {
      const body = requests.slice(requests.indexOf(`export async function ${fn}`));
      expect(body.slice(0, body.indexOf("\n}\n"))).toContain("customersOnly");
    }
    expect(read("src/server/owner/calendar.server.ts")).toContain("customersOnly(requests)");
    expect(read("src/server/assistant/reads.server.ts")).toContain("customersOnly(await enrich(");
    expect(read("src/server/owner/quote-inquiries.server.ts")).toContain("customersOnly(");
    expect(read("src/lib/owner/wave-map.ts")).toContain("email: q.email");
  });
  test("every reader that lists or counts people asks the one list, and nothing else decides", () => {
    const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
    const requests = read("src/server/owner/requests.server.ts");
    for (const fn of ["listRequests", "listToday", "listBookedStarts"]) {
      const body = requests.slice(requests.indexOf(`export async function ${fn}`));
      expect(body.slice(0, body.indexOf("\n}\n"))).toContain("customerEvents(");
    }
    expect(read("src/server/owner/calendar.server.ts")).toContain("customerEvents(");
    expect(read("src/server/owner/inbox.server.ts")).toContain("notCustomer(");
    expect(read("src/server/nudges/nudge-run.server.ts")).toContain("notCustomer(");
    // The ids and numbers live in one file only.
    for (const p of [
      "src/server/owner/requests.server.ts",
      "src/server/owner/inbox.server.ts",
      "src/server/owner/calendar.server.ts",
      "src/server/nudges/nudge-run.server.ts",
    ])
      for (const secret of [
        ...NOT_CUSTOMERS.contactIds,
        ...NOT_CUSTOMERS.phones,
        ...NOT_CUSTOMERS.emails,
      ])
        expect(read(p)).not.toContain(secret);
  });
});

describe("a label is not a first name", () => {
  test("a person is called by their first name", () => {
    for (const [name, first] of [
      ["Maria Lopez", "Maria"],
      ["Anne-Marie O'Neil", "Anne-Marie"],
      ["John Q. Public", "John"],
      ["Sofia", "Sofia"],
    ] as const) {
      expect(looksLikePerson(name)).toBe(true);
      expect(calledAs(name)).toBe(first);
    }
  });
  test("a business, or a name carrying the car or the job, is used whole", () => {
    for (const name of [
      "Garden State Motors LLC",
      "Mike Torres BMW X5",
      "ABC Towing",
      "Dan Reyes (tint)",
      "Sam Park Ceramic coat",
      "Joe Diaz 2021 RAM",
      "Luis Vega Jr/Sr",
    ]) {
      expect(looksLikePerson(name)).toBe(false);
      expect(calledAs(name)).toBe(name);
    }
  });
});

describe("Today with Wave quotes", () => {
  const quote = (id: string, sentDays: number, accepted: boolean) => ({
    id,
    number: id,
    customer: "Garden State Motors LLC",
    service: "Ceramic coating",
    totalCents: 174250,
    email: null,
    dueDate: "2027-01-10",
    events: [
      { type: "sent" as const, at: ago(sentDays) },
      ...(accepted ? [{ type: "accepted" as const, at: ago(1) }] : []),
    ],
  });
  const html = renderToStaticMarkup(
    <TodayView
      allOpen
      needs={[]}
      today={[]}
      conversations={[]}
      inquiries={[]}
      quotes={[quote("q1", 12, false), quote("q2", 20, false), quote("q3", 3, true)]}
      startedAt={NOW - 5 * 86_400_000}
      fetchedAt={NOW}
      status="success"
      offline={false}
      onRefresh={() => {}}
    />,
  );
  test("gone-quiet quotes are a line of their own: a count, no dollars, not in the headline", () => {
    // The headline is the Waiting number: an accepted quote to book is named beside it, not in it.
    expect(html).toContain("Nothing waiting on you");
    expect(html).toContain("1 accepted quote to book");
    expect(html).toContain("2 quotes gone quiet");
    expect(html).not.toContain('data-work-kind="chase"');
    const line = html.slice(html.indexOf("data-quiet-line"), html.indexOf('id="today-jobs"'));
    expect(line).not.toContain("$");
  });
  test("an accepted quote is a line pointing at Money, not a card on Today", () => {
    expect(html).not.toContain("<article");
    expect(html).not.toContain("No vehicle on file");
    expect(html).not.toContain("Vehicle not given");
  });
});

describe("the Inbox says nothing about a car until it knows", () => {
  const c: Conversation = {
    id: "c",
    contactId: "c",
    name: "Jane Smith",
    phone: null,
    email: null,
    preview: "Hi",
    lastAt: ago(0.01),
    lastDirection: "inbound",
  };
  const render = (vehiclesKnown: boolean) =>
    renderToStaticMarkup(
      <InboxView
        conversations={[c]}
        vehiclesKnown={vehiclesKnown}
        now={NOW}
        openQuotes={[]}
        actions={{
          loadThread: async () => ({ access: "ok", messages: [] }),
          sendReply: async () => ({ sent: false, reason: "disabled" }),
        }}
        offline={false}
        sendingEnabled={false}
      />,
    );
  test("no line while requests are still loading; the plain fact once they are", () => {
    expect(render(false)).not.toContain("No vehicle on file");
    expect(render(true)).toContain("No vehicle on file");
  });
});

describe("a way of paying with no Wave account says so", () => {
  const accounts = { cash: "acct-cash", card: null, transfer: "acct-bank", other: "acct-bank" };
  test("card is unset and named as unset; nothing is guessed for it", () => {
    expect(accountUnsetNote("cash", accounts)).toBeNull();
    expect(accountUnsetNote("transfer", accounts)).toBeNull();
    expect(accountUnsetNote("card", accounts)).toContain(
      "No Wave account has been chosen for card payments yet",
    );
  });
  test("the saved settings send cash to one account, transfer and other to another, card nowhere", () => {
    const sql = readFileSync(
      new URL(
        "../drizzle/migrations/0015_payment_accounts_cash_transfer_other.sql",
        import.meta.url,
      ),
      "utf8",
    );
    const value = (col: string) => new RegExp(`${col} = '([^']+)'`).exec(sql)?.[1];
    expect(value("account_cash")).toBeTruthy();
    expect(value("account_transfer")).toBe(value("account_other"));
    expect(value("account_cash")).not.toBe(value("account_transfer"));
    expect(sql).not.toContain("account_card");
  });
});
