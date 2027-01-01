// The only file in the assistant that changes anything outside its own
// records, split in two so the split can be checked:
//
// - ActWrites: reversible, reaches no customer, moves no money. A job's
//   status in this app's own records, and time blocked out with nobody
//   attached. Every call here has its opposite here.
// - CalendarWrites: a customer's appointment. Booking or moving one sets off
//   the appointments system's own automatic message to the customer (proven on
//   this account; the toNotify switch does not stop it), so the registry hands
//   this port only to a tool he has said yes to.
//
// - CustomerSends: a text or a quote to a customer. It is the only thing in
//   the assistant that reaches the send gate or the quote send module, and the
//   registry hands it only to a tool he has said yes to. A sent message cannot
//   be taken back, so nothing here has an opposite.
//
// tests/assistant-fence.test.ts reads this file.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import {
  quoteAgainHash,
  quoteHash,
  type QuoteDiscount,
  type QuoteLine,
  type QuoteReplaces,
  type VehicleSize,
} from "@/lib/owner/quotes";
import type { ServiceHold } from "@/lib/owner/holds";
import { refusalWords } from "@/lib/messaging/send-allowlist";
import type { Crm } from "@/server/owner/crm.server";
import { checkWritten, failureOf, written } from "@/server/owner/appointment-check.server";
import { failureLine } from "@/lib/owner/appointment-failure";
import { clearSms, isRefused, postSms } from "@/server/outbound/send-gate.server";
import { sendQuote, sendQuoteAgain, type SendResult } from "@/server/owner/quote-send.server";
import { dbTokenStore, mintSendToken } from "@/server/owner/quote-token.server";
import { repliesSendingEnabled } from "@/server/owner/reply-switch.server";

export type ActWrites = {
  /** Marks a job finished. Returns the status it had, which is how it is put back. */
  finishJob(jobId: string): Promise<string>;
  reopenJob(jobId: string, toStatus: string): Promise<void>;
  /** Blocks out time with no customer attached. Returns the block's id. */
  blockTime(startIso: string, endIso: string, title: string): Promise<string>;
  /** Removes a block. Refuses anything that is not blocked time in that window. */
  unblock(id: string, startIso: string, endIso: string): Promise<void>;
};

export type CalendarWrites = {
  book(input: {
    contactId: string;
    startIso: string;
    endIso: string;
    title: string;
  }): Promise<string>;
  /** Moves an appointment and keeps the status it has. */
  move(id: string, startIso: string, endIso: string, status: string): Promise<void>;
  /** Removes the appointment outright: a cancelled one would keep holding its time. */
  cancel(id: string): Promise<void>;
};

export function liveActs(db: SupabaseClient<Database>, crm: () => Crm): ActWrites {
  return {
    async finishJob(jobId) {
      const { data, error } = await db.rpc("assistant_finish_job", { p_job: jobId });
      if (error || typeof data !== "string")
        throw new Error("The job could not be marked finished.");
      return data;
    },
    async reopenJob(jobId, toStatus) {
      const { error } = await db.rpc("assistant_reopen_job", { p_job: jobId, p_status: toStatus });
      if (error) throw new Error("The job could not be reopened.");
    },
    blockTime: (startIso, endIso, title) =>
      crm().createBlock({ startTime: startIso, endTime: endIso, title }),
    async unblock(id, startIso, endIso) {
      const client = crm();
      const blocks = await client.listBlocks(Date.parse(startIso) - 1, Date.parse(endIso) + 1);
      // Only ever blocked time: an id that is a customer's appointment is not in this list.
      if (!blocks.some((b) => b.id === id))
        throw new Error("That blocked time is no longer there.");
      await client.deleteEvent(id);
    },
  };
}

export function liveCalendar(crm: () => Crm): CalendarWrites {
  // A refusal is said in the calendar's own words or as unexplained, never as a guess,
  // and a write counts only once the calendar shows exactly what was asked.
  const said = async <T>(act: "book" | "move", run: () => Promise<T>): Promise<T> => {
    try {
      return await run();
    } catch (e) {
      throw new Error(failureLine(act, failureOf(e)));
    }
  };
  return {
    book: ({ contactId, startIso, endIso, title }) =>
      said("book", async () => {
        const client = crm();
        // He asked for it and said yes, so it is confirmed, chosen here on purpose.
        // The customer is then told automatically that it is confirmed.
        const id = await written(() =>
          client.createAppointment({
            contactId,
            startTime: startIso,
            endTime: endIso,
            title,
            appointmentStatus: "confirmed",
          }),
        );
        await checkWritten(client, id, {
          startTime: startIso,
          endTime: endIso,
          appointmentStatus: "confirmed",
        });
        return id;
      }),
    move: (id, startIso, endIso, status) =>
      said("move", async () => {
        const client = crm();
        await written(() =>
          client.updateAppointment(id, {
            startTime: startIso,
            endTime: endIso,
            appointmentStatus: status,
          }),
        );
        await checkWritten(client, id, {
          startTime: startIso,
          endTime: endIso,
          appointmentStatus: status,
        });
      }),
    cancel: (id) => crm().deleteEvent(id),
  };
}

/** How one send ended. Only "sent" means the customer has it. */
export type SendEnd =
  | {
      state: "sent";
      waveId?: string;
      number?: string | null;
      /** Said after it: something he should know although it went. */
      note?: string;
    }
  | { state: "held" | "off" | "failed" | "unsure"; why: string };

export type CustomerSends = {
  /** One text to one contact. One attempt, never retried. */
  text(m: {
    contactId: string;
    /** The number on the contact, read in this same run. */
    phone: string;
    name: string;
    body: string;
  }): Promise<SendEnd>;
  /** Writes one quote in Wave, every line from his price list or at his own figure, and emails its link. */
  quote(q: {
    name: string;
    email: string;
    /** The size he gave, when he gave one. */
    size?: VehicleSize;
    lines: QuoteLine[];
    /** Money off, only when he asked for it. */
    discount: QuoteDiscount | null;
    holds: readonly ServiceHold[];
    /** What goes in his "What I sent" record. */
    summary: string;
    /** The earlier quote this one takes the place of. It is printed on the new one; the earlier one is left as it was sent. */
    replaces?: QuoteReplaces | null;
  }): Promise<SendEnd>;
  /** Emails a quote the customer already has, once more. Nothing on it changes. */
  again(q: {
    quoteId: string;
    number: string;
    name: string;
    email: string;
    totalCents: number;
    summary: string;
  }): Promise<SendEnd>;
};

export type SendEnv = {
  ownerId: string;
  /** The owner app's own connection to messages, or undefined when it is not set. */
  token: () => string | undefined;
  repliesFlag: string | undefined;
  quotesFlag: string | undefined;
  host: string | null;
  /** The server's own client: the send token and the permanent sent record. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- supabaseAdmin, kept loose so tests need no client
  admin: { from: (table: string) => any };
};

/**
 * The live sends. Every text leaves through clearSms + postSms and every quote
 * through sendQuote: this file calls no provider itself. Both stay off unless
 * their own switch is on and the request is on the live site.
 */
export function liveSends(env: SendEnv): CustomerSends {
  /** What the quote module said, in his words. Only "sent" ever means the customer has it. */
  const notSent = (out: Extract<SendResult, { sent: false }>): SendEnd => {
    const detail = out.detail ? ` ${out.detail}` : "";
    switch (out.reason) {
      case "disabled":
        return { state: "off", why: "sending quotes from here is switched off" };
      case "held_back":
        return { state: "held", why: `held back by test mode.${detail}` };
      case "unsure":
        return { state: "unsure", why: out.detail ?? "Wave gave no clear answer" };
      case "not_connected":
        return { state: "failed", why: "Wave isn't linked here" };
      case "blocked":
        return { state: "failed", why: out.detail ?? "the quote no longer passes its checks" };
      case "bad_token":
        return { state: "failed", why: "the quote could not be cleared to send" };
      default:
        return { state: "failed", why: out.detail ?? "Wave would not take it" };
    }
  };
  /** The permanent "What I sent" record. The send has already gone: never retried because this failed. */
  const sentRecord = async (
    kind: "reply" | "quote",
    name: string,
    detail: string,
    body: string,
  ) => {
    try {
      const { error } = await env.admin.from("owner_sent_activity").insert({
        owner_id: env.ownerId,
        kind,
        recipient_name: name,
        recipient_detail: detail,
        body,
      });
      if (error) console.error("[assistant] sent but activity record failed:", error.message);
    } catch (e) {
      console.error("[assistant] sent but activity record failed:", e);
    }
  };
  return {
    async text(m) {
      // Checked first, before any network call: off everywhere but the live site.
      if (!repliesSendingEnabled(env.repliesFlag, env.host))
        return { state: "off", why: "texting from here is switched off" };
      const token = env.token();
      if (!token) return { state: "failed", why: "messages aren't connected" };
      const pass = await clearSms({
        kind: "assistant_text",
        contactId: m.contactId,
        token,
        ref: m.contactId,
        knownNumber: m.phone,
      });
      if (isRefused(pass)) return { state: "held", why: `held back, ${refusalWords(pass.reason)}` };
      let res: Response;
      try {
        // Exactly one attempt; never retried, so a text can never go twice.
        res = await postSms(pass, { message: m.body, timeoutMs: 10_000 });
      } catch {
        return { state: "unsure", why: "no answer came back, so it may or may not have gone" };
      }
      if (!res.ok) {
        console.error(`[assistant] text -> ${res.status}: ${await res.text().catch(() => "")}`);
        return {
          state: "failed",
          why:
            res.status === 401 || res.status === 403
              ? "the app has no access to send messages"
              : "the message service turned it down",
        };
      }
      await sentRecord("reply", m.name, m.phone, m.body);
      return { state: "sent" };
    },
    async quote(q) {
      const store = dbTokenStore(env.admin);
      let token: string;
      try {
        token = await mintSendToken(
          store,
          env.ownerId,
          await quoteHash(q.lines, q.email, q.discount, q.replaces ?? null),
        );
      } catch {
        return { state: "failed", why: "the quote could not be prepared. Nothing was changed" };
      }
      const out = await sendQuote({
        store,
        ownerId: env.ownerId,
        token,
        lines: q.lines,
        discount: q.discount,
        replaces: q.replaces ?? null,
        email: q.email,
        customerName: q.name,
        size: q.size ?? null,
        holds: q.holds,
        flag: env.quotesFlag,
        host: env.host,
      });
      if (out.sent) {
        await sentRecord("quote", q.name, q.email, q.summary);
        return {
          state: "sent",
          waveId: out.estimateId,
          number: out.number,
          ...(out.note ? { note: out.note } : {}),
        };
      }
      return notSent(out);
    },
    async again(q) {
      const store = dbTokenStore(env.admin);
      let token: string;
      try {
        token = await mintSendToken(
          store,
          env.ownerId,
          await quoteAgainHash(q.quoteId, q.email, q.totalCents),
        );
      } catch {
        return { state: "failed", why: "the quote could not be prepared. Nothing was changed" };
      }
      const out = await sendQuoteAgain({
        store,
        ownerId: env.ownerId,
        token,
        estimateId: q.quoteId,
        email: q.email,
        totalCents: q.totalCents,
        flag: env.quotesFlag,
        host: env.host,
      });
      if (out.sent) {
        await sentRecord("quote", q.name, q.email, q.summary);
        return {
          state: "sent",
          waveId: out.estimateId,
          number: out.number,
          ...(out.note ? { note: out.note } : {}),
        };
      }
      return notSent(out);
    },
  };
}
