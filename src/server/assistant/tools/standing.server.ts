// Where things stand right now, in one look: what is booked today, what is
// waiting on him, and which next step may be offered. Looks only.
//
// A suggestion is offered once. Each one is tied to exactly what lies under it
// (the ids of the requests, quotes or conversations); once it has been handed
// to the model it is used up, and it comes back only when those change. An
// assistant that asks the same question every morning is worse than a silent
// one, so this is held in code and not left to the instructions.
import { z } from "zod";
import { chaseList } from "@/lib/owner/quotes";
import { nyWall } from "@/lib/owner/time";
import { MISSED_HEADING, WAITING_HEADINGS, waitingPiles } from "@/lib/owner/waiting";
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

    // One definition, the Waiting screen's own: its three counted groups and
    // the missed list. Nothing here counts or offers a customer any other way,
    // so the parts always add up to the total and nobody is offered twice.
    const piles = waitingPiles(
      {
        requests: unconfirmed.status === "fulfilled" ? unconfirmed.value : null,
        inquiries: inquiries.status === "fulfilled" ? inquiries.value : null,
        conversations: conversations.status === "fulfilled" ? conversations.value : null,
      },
      ctx.now,
    );
    const size = (ids: string[] | null) => ids?.length ?? UNREAD;
    await offer(
      "confirm_bookings",
      piles.confirm ?? [],
      (c) =>
        `go through the ${n(c, "booking request", "booking requests")} under "${WAITING_HEADINGS.confirm}"`,
    );
    await offer(
      "price_jobs",
      piles.price ?? [],
      (c) => `price the ${n(c, "job", "jobs")} under "${WAITING_HEADINGS.price}"`,
    );
    await offer(
      "reply_waiting",
      piles.reply ?? [],
      (c) =>
        `look at the ${n(c, "customer", "customers")} under "${WAITING_HEADINGS.reply}", who wrote and have had no answer`,
    );
    await offer(
      "close_missed",
      piles.missed ?? [],
      (c) =>
        `close out the ${n(c, "booking request", "booking requests")} under "${MISSED_HEADING}", whose time went by`,
    );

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

    const minutes = wall.minutes;
    return {
      partOfDay: minutes < 12 * 60 ? "morning" : minutes < 17 * 60 ? "afternoon" : "evening",
      bookedToday,
      // The Waiting screen, in its own words. total is these three added up.
      waitingOnHim: {
        total: piles.total ?? UNREAD,
        confirmABooking: size(piles.confirm),
        priceAJob: size(piles.price),
        reply: size(piles.reply),
      },
      // Listed at the bottom of Waiting under "Missed — close these out". Not in the count.
      missedCloseTheseOut: size(piles.missed),
      // On Money, not on Waiting. Not in the count.
      quotesGoneQuiet: quietQuotes,
      mayOffer,
      names: `Use the Waiting screen's names: "${WAITING_HEADINGS.confirm}", "${WAITING_HEADINGS.price}", "${WAITING_HEADINGS.reply}", and "${MISSED_HEADING}". total is the first three added up: say it as the number waiting on him and never add the missed ones or the quiet quotes to it. A customer who only asked for a time through the website is a booking request and is never under "${WAITING_HEADINGS.reply}".`,
      note: "Offer at most one next step, and only one listed under mayOffer, put as a short question in your own words. If mayOffer is empty, offer nothing: each of those has been put to him already and nothing under it has changed. Anything that reads as could not be read is not zero: say it could not be read.",
    };
  },
};
