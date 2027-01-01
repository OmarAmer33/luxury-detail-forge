// The fence around appointment writes, in the style of send-allowlist.test.ts.
//
// Proven on this account on 15 December: an appointment write with no
// appointmentStatus is treated as "confirmed" and the customer is emailed that
// it is, and toNotify false does not stop the automatic messages. So there is
// one module that writes appointments, it refuses a body with no chosen
// status, and nothing else may name the write address.
import { expect, test, describe } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import {
  APPOINTMENT_STATUSES,
  AppointmentWriteRefused,
  appointmentBody,
  appointmentWrites,
  type AppointmentSend,
} from "../src/server/owner/appointment-writes.server";
import { createCrm } from "../src/server/owner/crm.server";
import { CUSTOMER_MESSAGED, askOnce } from "../src/lib/assistant/contract";
import { assistantInstructions } from "../src/lib/assistant/instructions";

const ROOT = join(import.meta.dir, "..");
const CHOKEPOINT = "src/server/owner/appointment-writes.server.ts";
/** Not ours to change in this pass: the website's booking endpoint writes its own request. */
const PUBLIC_BOOKING = "src/routes/api/public/send-booking-email.ts";

function walk(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(e.name)) out.push(relative(ROOT, p));
  }
  return out;
}
const FILES = walk(join(ROOT, "src")).sort();
const source = (f: string) => readFileSync(join(ROOT, f), "utf8");
/** Code only: a comment may name the thing it forbids. */
const code = (f: string) =>
  source(f)
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
const holding = (re: RegExp) => FILES.filter((f) => re.test(code(f)));

function recorder() {
  const sent: { method: string; path: string; body: Record<string, unknown> }[] = [];
  const send: AppointmentSend = async (method, path, body) => {
    sent.push({ method, path, body });
    return { id: "new-1" };
  };
  return {
    sent,
    writes: appointmentWrites(send, { locationId: "L", calendarId: "C", assignedUserId: "U" }),
  };
}

describe("appointment writes: one way out", () => {
  test("only the write module names the appointment write address", () => {
    // Everything under /calendars/events/ except blocked time is a customer's appointment.
    expect(holding(/calendars\/events\/(?!block-slots)/)).toEqual(
      [CHOKEPOINT, PUBLIC_BOOKING].sort(),
    );
  });

  test("the one exception, the website's booking request, sets its status in the body both times", () => {
    const booking = code(PUBLIC_BOOKING);
    const body = /const apptBody = \{[\s\S]*?\};/.exec(booking)?.[0] ?? "";
    expect(body).toMatch(/appointmentStatus: "new"/);
    // Two requests go to that address and both carry that body.
    expect(booking.match(/ghlFetch\(apptUrl,/g)?.length).toBe(2);
    expect(booking).toMatch(/body: JSON\.stringify\(apptBody\)/);
    expect(booking).toMatch(/body: JSON\.stringify\(\{\s*\.\.\.apptBody,/);
    expect(booking.match(/calendars\/events\//g)?.length).toBe(1);
  });

  test("every caller of the appointments client names a status where it calls", () => {
    const callers = holding(/\.(createAppointment|updateAppointment)\(/);
    expect(callers).toEqual([
      "src/server/assistant/writes.server.ts",
      "src/server/owner/requests.server.ts",
    ]);
    for (const f of callers) {
      const calls = [
        ...code(f).matchAll(/\.(?:createAppointment|updateAppointment)\(([\s\S]*?)\}\)/g),
      ];
      expect(calls.length).toBeGreaterThan(0);
      for (const c of calls) expect(c[1]).toMatch(/appointmentStatus/);
    }
  });

  test("inside the module, every create and update body comes from the one builder", () => {
    const src = code(CHOKEPOINT);
    const sends = [...src.matchAll(/send\(\s*"(POST|PUT)",[\s\S]*?\);/g)];
    expect(sends.length).toBe(2);
    for (const s of sends) expect(s[0]).toMatch(/, body\);$/);
    expect(src.match(/const body = appointmentBody\(/g)?.length).toBe(2);
    // The only request with no status is the removal, which has no body to carry one.
    // Four requests: create, update, the removal, and one read that changes nothing.
    expect(src.match(/send\(/g)?.length).toBe(4);
    expect(src.match(/send\(\s*"GET"/g)?.length).toBe(1);
    expect(src).toMatch(
      /send\("DELETE", `\/calendars\/events\/\$\{encodeURIComponent\(id\)\}`, \{\}\)/,
    );
  });
});

describe("appointment writes: no body without a chosen status", () => {
  test("a create and an update each carry the status the caller chose", async () => {
    const { sent, writes } = recorder();
    await writes.create({
      contactId: "c1",
      startTime: "2026-12-21T15:00:00.000Z",
      endTime: "2026-12-21T17:00:00.000Z",
      title: "Detail",
      appointmentStatus: "confirmed",
    });
    await writes.update("a1", { startTime: "2026-12-22T15:00:00.000Z", appointmentStatus: "new" });
    expect(sent.map((s) => [s.method, s.path])).toEqual([
      ["POST", "/calendars/events/appointments"],
      ["GET", "/calendars/events/appointments/a1"],
      ["PUT", "/calendars/events/appointments/a1"],
    ]);
    expect(sent[0]?.body["appointmentStatus"]).toBe("confirmed");
    expect(sent[2]?.body["appointmentStatus"]).toBe("new");
    expect(sent[2]?.body).not.toHaveProperty("endTime");
  });

  test("a missing, empty or unknown status is refused before any request is made", async () => {
    const bad: unknown[] = [undefined, null, "", "Confirmed", "booked", 1, true, {}];
    for (const status of bad) {
      const { sent, writes } = recorder();
      const patch = { startTime: "2026-12-22T15:00:00.000Z", appointmentStatus: status };
      // The types forbid this; the point is that the runtime does too.
      expect(() => writes.update("a1", patch as never)).toThrow(AppointmentWriteRefused);
      expect(() =>
        writes.create({
          contactId: "c",
          startTime: "s",
          endTime: "e",
          title: "t",
          ...patch,
        } as never),
      ).toThrow(AppointmentWriteRefused);
      expect(sent).toEqual([]);
    }
    const { sent, writes } = recorder();
    // A change of time alone, the exact write that told a customer they were confirmed.
    expect(() => writes.update("a1", { startTime: "2026-12-22T15:00:00.000Z" } as never)).toThrow(
      /would treat that as confirmed/,
    );
    expect(sent).toEqual([]);
  });

  test("the builder cannot return a body without one of the known statuses", () => {
    for (const s of APPOINTMENT_STATUSES)
      expect(appointmentBody({ appointmentStatus: s })["appointmentStatus"]).toBe(s);
    expect(() => appointmentBody({ startTime: "x" })).toThrow(AppointmentWriteRefused);
    expect(() => appointmentBody({ appointmentStatus: undefined })).toThrow(
      AppointmentWriteRefused,
    );
  });

  test("the real appointments client refuses too, and nothing reaches the network", async () => {
    const real = globalThis.fetch;
    let requests = 0;
    globalThis.fetch = (async () => {
      requests++;
      return Response.json({ id: "x" });
    }) as unknown as typeof fetch;
    try {
      const crm = createCrm("offline-placeholder");
      await expect(
        crm.updateAppointment("a1", { startTime: "2026-12-22T15:00:00.000Z" } as never),
      ).rejects.toThrow(AppointmentWriteRefused);
      await expect(
        crm.createAppointment({
          contactId: "c",
          startTime: "s",
          endTime: "e",
          title: "t",
        } as never),
      ).rejects.toThrow(AppointmentWriteRefused);
      expect(requests).toBe(0);
      await crm.updateAppointment("a1", { appointmentStatus: "confirmed" });
      // One read to keep the current assignee, then the update itself.
      expect(requests).toBe(2);
    } finally {
      globalThis.fetch = real;
    }
  });
});

describe("blocked time is not an appointment", () => {
  test("it goes to the blocked-time address and carries no customer and no status", async () => {
    const real = globalThis.fetch;
    const calls: { url: string; body: Record<string, unknown> }[] = [];
    globalThis.fetch = (async (url: string, init: RequestInit) => {
      calls.push({ url: String(url), body: JSON.parse(String(init.body)) });
      return Response.json({ id: "b1" });
    }) as unknown as typeof fetch;
    try {
      await createCrm("offline-placeholder").createBlock({
        startTime: "2026-12-21T15:00:00.000Z",
        endTime: "2026-12-21T17:00:00.000Z",
        title: "Out",
      });
    } finally {
      globalThis.fetch = real;
    }
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toMatch(/\/calendars\/events\/block-slots$/);
    expect(Object.keys(calls[0]?.body ?? {}).sort()).toEqual(
      ["calendarId", "endTime", "locationId", "startTime", "title"].sort(),
    );
  });
});

describe("no screen calls Confirm or Move silent", () => {
  test("the owner app nowhere says that no message, or no email, goes to a customer", () => {
    const owner = FILES.filter((f) => /^src\/(components\/owner|lib\/owner|routes\/app)/.test(f));
    const claim =
      /no message sent|No text or email|Customer message: <strong>none|No customer message is sent\.["`]|sends nothing to your customers|Nothing goes to a customer unless/;
    expect(owner.filter((f) => claim.test(source(f)))).toEqual([]);
  });
});

describe("nothing claims the notify switch protects a customer", () => {
  test("wherever toNotify is named, the same passage says it does not stop the messages", () => {
    const docs = ["src/server/assistant/AGENTS.md", "src/server/owner/AGENTS.md", "AGENTS.md"];
    const named = [...FILES, ...docs].filter((f) => /toNotify/.test(source(f)));
    expect(named).toContain(PUBLIC_BOOKING);
    expect(named).toContain(CHOKEPOINT);
    // The booking endpoint sets it far below its comment; the comment must carry the correction.
    expect(source(PUBLIC_BOOKING)).toMatch(
      /toNotify:false does not stop the CRM's own\s+\/\/ messages/,
    );
    expect(source(PUBLIC_BOOKING)).not.toMatch(/only notification/);
    for (const f of named.filter((n) => n !== PUBLIC_BOOKING)) {
      const text = source(f);
      for (const m of text.matchAll(/toNotify/g)) {
        const around = text.slice(Math.max(0, m.index - 250), m.index + 250);
        expect(`${f}: ${/not (to )?stop/i.test(around)}`).toBe(`${f}: true`);
      }
    }
    // The only code that sets it is the write module.
    expect(holding(/toNotify/)).toEqual([PUBLIC_BOOKING, CHOKEPOINT].sort());
  });

  test("the question he is asked says the customer will be messaged, once or for a batch", () => {
    expect(CUSTOMER_MESSAGED).toMatch(/^The customer will be messaged automatically\./);
    expect(CUSTOMER_MESSAGED).not.toMatch(/can't be ruled out|No text goes/);
    expect(CUSTOMER_MESSAGED).not.toContain("!");
    expect(askOnce(["Move Maria's detail."])).toContain(CUSTOMER_MESSAGED);
    expect(askOnce(["Cancel Maria", "Cancel Sam"])).toContain(CUSTOMER_MESSAGED);
    expect(assistantInstructions(Date.parse("2026-12-19T16:00:00Z"))).toMatch(
      /message the customer automatically/,
    );
  });
});
