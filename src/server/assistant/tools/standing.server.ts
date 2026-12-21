// Where things stand right now, in one look: what is booked today, what is
// waiting on him, and which next step may be offered. Looks only.
//
// A suggestion is offered once. Each one is tied to exactly what lies under it
// (the ids of the requests, quotes or conversations); once it has been handed
// to the model it is used up, and it comes back only when those change. An
// assistant that asks the same question every morning is worse than a silent
// one, so this is held in code and not left to the instructions.
import { z } from "zod";
import { waitingMinutes } from "@/lib/owner/inbox";
import { chaseList } from "@/lib/owner/quotes";
import { nyWall } from "@/lib/owner/time";
import { waitingLists, waitingTotal, isMissed } from "@/lib/owner/waiting";
import type { LookTool } from "../registry.server";
import { isOpenQuote } from "./send.server";

const none = z.object({});
const UNREAD = "could not be read just now";
const about = (ids: readonly string[]) => [...ids].sort().join(",");

export const standingTool: LookTool<z.infer<typeof none>> = {
  name: "where_things_stand",
  description:
    "What is booked today, how many things are waiting on him, and which next step, if any, may be offered to him. Call it when he says hello or asks how things look, and before suggesting anything he did not ask for.",
  permission: "act",
  changes: false,
  schema: none,
  parameters: { type: "object", properties: {}, required: [], additionalProperties: false },
  async run(_args, ctx) {
    const wall = nyWall(ctx.now);
    const [week, unconfirmed, conversations, books, inquiries] = await Promise.allSettled([
      ctx.reads.week(wall.date, ctx.now),
      ctx.reads.unconfirmed(ctx.now),
      ctx.reads.conversations(ctx.now),
      ctx.reads.books(),
      ctx.reads.inquiries(ctx.now),
    ]);
    const mayOffer: { offer: string; about: string }[] = [];
    /** Handed over only the first time for these exact things. */
    const offer = async (key: string, ids: readonly string[], say: (n: number) => string) => {
      if (ids.length && (await ctx.offerOnce(key, about(ids))))
        mayOffer.push({ offer: key, about: say(ids.length) });
    };
    const n = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

    let bookedToday: number | string = UNREAD;
    if (week.status === "fulfilled")
      bookedToday = week.value.jobs.filter(
        (j) =>
          nyWall(Date.parse(j.startTime)).date <= wall.date &&
          nyWall(Date.parse(j.endTime)).date >= wall.date,
      ).length;

    let toConfirm: number | string = UNREAD;
    let missed: number | string = UNREAD;
    if (unconfirmed.status === "fulfilled") {
      const gone = unconfirmed.value.filter((r) => isMissed(r, ctx.now));
      const live = unconfirmed.value.filter((r) => !isMissed(r, ctx.now));
      toConfirm = live.length;
      missed = gone.length;
      await offer(
        "confirm_bookings",
        live.map((r) => r.id),
        (c) =>
          `go through the ${n(c, "booking request", "booking requests")} waiting to be confirmed`,
      );
      await offer(
        "close_missed",
        gone.map((r) => r.id),
        (c) =>
          `go after the ${n(c, "booking request", "booking requests")} whose time went by without an answer`,
      );
    }

    let waitingOnReply: number | string = UNREAD;
    if (conversations.status === "fulfilled") {
      const waiting = conversations.value.filter((c) => waitingMinutes(c, ctx.now) !== null);
      waitingOnReply = waiting.length;
      await offer(
        "reply_waiting",
        waiting.map((c) => c.id),
        (c) => `look at the ${n(c, "customer", "customers")} still waiting on a reply`,
      );
    }

    let quietQuotes: number | string = UNREAD;
    if (books.status === "fulfilled") {
      const quiet = chaseList(
        books.value.quotes.filter((q) => isOpenQuote(q, ctx.now)),
        ctx.now,
      );
      quietQuotes = quiet.length;
      await offer(
        "chase_quiet_quotes",
        quiet.map((q) => q.id),
        (c) => `check in on the ${n(c, "quote", "quotes")} that went quiet`,
      );
    }

    const lists = waitingLists(
      {
        requests: unconfirmed.status === "fulfilled" ? unconfirmed.value : [],
        inquiries: inquiries.status === "fulfilled" ? inquiries.value : [],
        conversations: conversations.status === "fulfilled" ? conversations.value : [],
      },
      ctx.now,
    );
    const price =
      inquiries.status === "fulfilled" && unconfirmed.status === "fulfilled" ? lists.price : null;
    if (price)
      await offer(
        "price_jobs",
        price.map((r) => r.id),
        (c) => `price the ${n(c, "job", "jobs")} waiting for a quote`,
      );
    const total = waitingTotal({
      confirm: unconfirmed.status === "fulfilled" ? lists.confirm.length : null,
      price: price ? price.length : null,
      reply: conversations.status === "fulfilled" ? lists.reply.length : null,
    });
    const minutes = wall.minutes;
    return {
      partOfDay: minutes < 12 * 60 ? "morning" : minutes < 17 * 60 ? "afternoon" : "evening",
      bookedToday,
      waitingOnHim: {
        total: total ?? UNREAD,
        bookingsToConfirm: toConfirm,
        jobsToPrice: price ? price.length : UNREAD,
        customersWaitingOnAReply: waitingOnReply,
      },
      // Not counted as waiting on him today: listed at the bottom of Waiting.
      missedBookingRequests: missed,
      quotesGoneQuiet: quietQuotes,
      mayOffer,
      note: "Offer at most one next step, and only one listed under mayOffer, put as a short question in your own words. If mayOffer is empty, offer nothing: each of those has been put to him already and nothing under it has changed. Anything that reads as could not be read is not zero: say it could not be read.",
    };
  },
};
