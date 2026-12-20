// Three rules from the second pass over real records:
//  - nobody still waiting may be on no screen: Requests looks back 90 days,
//    and Today's headline and cards still take only what went by in the last
//    48 hours, with the rest as a count that matches Requests;
//  - an automatic send is never an answer, whatever route sent it: the shop's
//    templated texts go out the same way a typed reply does, so they are
//    recognised by their wording;
//  - Money's gone-quiet row is a count and never a dollar figure.
// Offline: the CRM is a stub and nothing here can reach a network.
import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import {
  MESSAGE_KINDS,
  customerMessage,
  readyMessage,
  reviewMessage,
  type BookingKind,
  type JobLength,
  type MessageKind,
} from "../src/lib/messaging/customer-messages";
import { isAutomaticText } from "../src/lib/messaging/automatic-texts";
import {
  isAutomaticSend,
  normalizeConversation,
  normalizeMessage,
  standingFromThread,
} from "../src/lib/owner/inbox";
import { moneySummary } from "../src/lib/owner/money";
import type { SentQuote } from "../src/lib/owner/quotes";
import { MoneyView } from "../src/components/owner/MoneyView";
import { TodayView } from "../src/components/owner/TodayView";
import { partitionTodayRequests } from "../src/lib/owner/today-work";
import {
  REQUESTS_BACK_DAYS,
  findAppointment,
  listRequests,
  listToday,
} from "../src/server/owner/requests.server";
import type { Crm, CrmEvent } from "../src/server/owner/crm.server";

const NOW = Date.parse("2026-12-10T18:00:00Z");
const DAY = 86_400_000;
const ago = (days: number) => new Date(NOW - days * DAY).toISOString();

// ---- 1. the Requests window -------------------------------------------------
const waiting = (id: string, days: number): CrmEvent => ({
  id,
  appointmentStatus: "new",
  startTime: ago(days),
  endTime: new Date(NOW - days * DAY + 30 * 60_000).toISOString(),
  contactId: `c-${id}`,
  title: `Website request — Full Detail (approx. 3 hrs) — Person ${id}`,
});
const ALL = [waiting("d5", 5), waiting("d31", 31), waiting("d46", 46), waiting("d89", 89)];
function crm() {
  const asked: number[] = [];
  const stub = {
    async listEvents(from: number, to: number) {
      asked.push(Math.round((NOW - from) / DAY));
      return ALL.filter((e) => Date.parse(e.startTime) >= from && Date.parse(e.startTime) <= to);
    },
    async vehicleFieldId() {
      return null;
    },
    async getContact() {
      return { firstName: "Pat", lastName: "Example", phone: "+19085550100" };
    },
  } as unknown as Crm;
  return { stub, asked };
}

describe("nobody still waiting is invisible", () => {
  test("Requests lists someone who has waited 31, 46 or 89 days", async () => {
    const { stub, asked } = crm();
    const ids = (await listRequests(stub, NOW)).map((r) => r.id).sort();
    expect(ids).toEqual(["d31", "d46", "d5", "d89"]);
    expect(asked).toEqual([90]);
    expect(REQUESTS_BACK_DAYS).toBe(90);
  });
  test("the older ones never reach Today's cards: they are a count that matches Waiting, and the headline is the Waiting number", async () => {
    const { stub } = crm();
    const t = await listToday(stub, NOW);
    const groups = partitionTodayRequests(t.needs, NOW);
    expect(groups.next).toEqual([]);
    expect(groups.elapsed).toEqual([]);
    expect(groups.hiddenStale).toBe((await listRequests(stub, NOW)).length);
    const html = renderToStaticMarkup(
      <TodayView
        allOpen
        needs={t.needs}
        today={[]}
        conversations={[]}
        inquiries={[]}
        quotes={[]}
        startedAt={NOW - 5 * DAY}
        fetchedAt={NOW}
        status="success"
        offline={false}
        actions={
          {
            confirm: async () => ({ ok: true }),
            decline: async () => ({ ok: true }),
            reschedule: async () => ({ ok: true }),
          } as never
        }
        onRefresh={() => {}}
      />,
    );
    // The headline is the number on the Waiting tab, which lists all four.
    expect(html).toContain("4 waiting on you");
    expect(html).toContain("4 older missed requests are kept in Waiting");
    expect(html).not.toContain("data-need=");
    expect(html).not.toContain("Person d46");
  });
  test("anything Requests can list can also be opened", async () => {
    const { stub } = crm();
    expect((await findAppointment(stub, "d89", NOW))?.request.id).toBe("d89");
  });
});

// ---- 2. an automatic send is never an answer --------------------------------
const WHEN = { day: "Mon, Dec 14", time: "10:00 AM" };
const LENGTHS: (JobLength | undefined)[] = [
  undefined,
  { kind: "fullDay" },
  { kind: "twoDays" },
  { kind: "hours", hours: 1 },
  { kind: "hours", hours: 2.5 },
  { kind: "hours", hours: 12 },
];
/** Every text the shop can send by template, across the blanks that change its shape. */
function everyTemplatedText(): { kind: MessageKind; body: string }[] {
  const out: { kind: MessageKind; body: string }[] = [];
  for (const kind of MESSAGE_KINDS) {
    for (const name of ["Jane Smith", "", "Dr. O'Neil-Vázquez"])
      for (const vehicle of ["2021 Honda Civic", null]) {
        if (kind === "ready") out.push({ kind, body: readyMessage({ name, vehicle }) });
        else if (kind === "review")
          out.push({
            kind,
            body: reviewMessage({ name, vehicle, url: "https://g.page/r/CbNi0UEjeI0WEAI/review" }),
          });
        else
          for (const service of [
            "Full Detail (approx. 3 hrs)",
            "Not sure - recommend something",
            null,
          ])
            for (const length of LENGTHS)
              out.push({
                kind,
                body: customerMessage(kind as BookingKind, {
                  name,
                  service,
                  vehicle,
                  when: WHEN,
                  ...(length ? { length } : {}),
                }),
              });
      }
  }
  return out;
}
const request = (days: number) => ({
  id: `a${days}`,
  messageType: "TYPE_ACTIVITY_APPOINTMENT",
  direction: "outbound",
  body: "Website request — Full Detail — Jane Smith",
  dateAdded: ago(days),
  activity: { data: { id: "appt1" } },
});
/** A text exactly as a typed reply is recorded: nothing about it says "automatic". */
const text = (direction: "inbound" | "outbound", days: number, body: string) => ({
  id: `m${days}`,
  messageType: "TYPE_SMS",
  direction,
  body,
  dateAdded: ago(days),
  source: "app",
  userId: "someone",
  status: "delivered",
});
const open = () => "open" as const;

describe("an automatic send is never an answer, whatever sent it", () => {
  const all = everyTemplatedText();

  test("every kind of templated text is covered here", () => {
    expect(new Set(all.map((t) => t.kind))).toEqual(new Set(MESSAGE_KINDS));
    expect(all.length).toBeGreaterThan(200);
  });

  test("no templated text ever counts as an answer to a request or to a message", () => {
    for (const { kind, body } of all) {
      // With and without the line the messaging platform adds at the end.
      for (const sent of [
        body,
        `${body}\nReply STOP to unsubscribe.`,
        body.replace(/'/g, "\u2019"),
      ]) {
        const label = `${kind}: ${sent}`;
        expect(isAutomaticText(sent), label).toBe(true);
        expect(
          standingFromThread([request(9), text("outbound", 8.9, sent)], open),
          label,
        ).toMatchObject({ state: "waiting", ask: "requested", askedAt: ago(9), notice: true });
        expect(
          standingFromThread(
            [text("inbound", 9, "Can I come earlier?"), text("outbound", 8, sent)],
            open,
          ),
          label,
        ).toMatchObject({ state: "waiting", ask: "wrote", askedAt: ago(9) });
        expect(normalizeMessage(text("outbound", 1, sent))?.automatic, label).toBe(true);
      }
    }
  });

  test("the workflow sources still count as automatic, by the same single test", () => {
    for (const source of ["workflow", "campaign", "bulk_actions"])
      expect(isAutomaticSend({ source, body: "anything" })).toBe(true);
  });

  test("the list alone already knows a templated last text is not his reply", () => {
    const body = customerMessage("received", {
      name: "Jane Smith",
      service: "Full Detail",
      vehicle: "2021 Honda Civic",
      when: WHEN,
    });
    const c = normalizeConversation({
      id: "c1",
      lastMessageDate: ago(1),
      lastMessageType: "TYPE_SMS",
      lastMessageDirection: "outbound",
      lastOutboundMessageAction: "manual",
      lastMessageBody: body,
    });
    expect(c?.lastAutomatic).toBe(true);
    expect(c?.standing?.state).toBe("automatic");
  });

  test("something he typed is still an answer, even when it sounds like one of ours", () => {
    for (const typed of [
      "Hi Jane, yes Tuesday at 10 works. See you then.",
      "Top Elite Auto here, call me back when you can",
      "Your car is ready",
      "Hi Jane, you're booked. Call (908) 293-3934 if anything changes.",
    ]) {
      expect(isAutomaticText(typed), typed).toBe(false);
      expect(standingFromThread([request(9), text("outbound", 8, typed)], open).state).toBe(
        "answered",
      );
    }
    expect(isAutomaticText("")).toBe(false);
    expect(isAutomaticText(null)).toBe(false);
  });
});

// ---- 3. Money's gone-quiet row ----------------------------------------------
describe("Money's gone-quiet row is a count, never dollars", () => {
  const q = (id: string, cents: number, sentDaysAgo: number): SentQuote =>
    ({
      id,
      customer: `Customer ${id}`,
      totalCents: cents,
      events: [{ type: "sent", at: ago(sentDaysAgo) }],
    }) as unknown as SentQuote;
  const quotes = [q("o1", 12345, 1), q("q1", 1393590, 5), q("q2", 77777, 9)];
  const s = moneySummary(
    { wave: { quotes, payments: [] }, bookedCount: 0, startedAt: ago(3) },
    NOW,
  );

  test("the figure carries no amount at all", () => {
    const quiet = s.buckets.find((b) => b.bucket === "quiet");
    expect(quiet?.figure).toEqual({ kind: "count", count: 2 });
    expect(Object.keys(quiet?.figure ?? {})).not.toContain("cents");
  });
  test("the row shows 2 quotes and no dollar sign; open quotes keep their total", () => {
    const html = renderToStaticMarkup(<MoneyView summary={s} onBucket={() => {}} />);
    const row = html.slice(html.indexOf("Show quotes: Gone quiet"));
    const mine = row.slice(0, row.indexOf("</button>"));
    expect(mine).toContain(">2</span>");
    expect(mine).toContain("quotes");
    expect(mine).not.toContain("$");
    expect(html).not.toContain("13,935.90");
    expect(html).not.toContain("14,713.67");
    const openRow = html.slice(
      html.indexOf("Show quotes: Open quotes"),
      html.indexOf("Show quotes: Gone quiet"),
    );
    expect(openRow).toContain("$123.45");
  });
});
