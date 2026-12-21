import { z } from "zod";
import { formatCents, quoteState } from "@/lib/owner/quotes";
import { waveCents } from "@/lib/owner/wave-map";
import type { LookTool } from "../registry.server";
import { appointmentLine, whenText } from "./when";
import { nameMatches } from "./who";

const schema = z.object({ name: z.string().trim().min(2).max(80) });
const DAY = 86_400_000;
const COULD_NOT_READ = "Could not be read just now.";

/** One named customer across appointments, messages, Wave and this app's own records. Looks only. */
export const historyTool: LookTool<z.infer<typeof schema>> = {
  name: "customer_history",
  description:
    "A named customer's history: their appointments, their messages, their quotes and invoices in Wave, their jobs here, and notes kept about them.",
  permission: "act",
  changes: false,
  schema,
  parameters: {
    type: "object",
    properties: { name: { type: "string", description: "The customer's name as he said it." } },
    required: ["name"],
    additionalProperties: false,
  },
  async run(args, ctx) {
    const is = (name: string | null | undefined) => !!name && nameMatches(args.name, name);
    const [appointments, conversations, books, invoices, jobs, notes, calls] =
      await Promise.allSettled([
        ctx.reads.appointments(ctx.now - 365 * DAY, ctx.now + 180 * DAY),
        ctx.reads.conversations(ctx.now),
        ctx.reads.books(),
        ctx.reads.invoices(),
        ctx.reads.jobs(),
        ctx.kept("note"),
        ctx.kept("call"),
      ]);
    const names = new Set<string>();
    const seen = <T>(rows: T[], nameOf: (r: T) => string) => {
      for (const r of rows) names.add(nameOf(r));
      return rows;
    };
    const out = {
      appointments:
        appointments.status === "fulfilled"
          ? seen(
              appointments.value.filter((a) => is(a.name)),
              (a) => a.name,
            )
              .sort((a, b) => b.startTime.localeCompare(a.startTime))
              .map((a) => ({
                ...appointmentLine(a),
                confirmed: a.status !== "new",
                stillToCome: Date.parse(a.startTime) >= ctx.now,
              }))
          : COULD_NOT_READ,
      messages:
        conversations.status === "fulfilled"
          ? seen(
              conversations.value.filter((c) => is(c.name)),
              (c) => c.name,
            ).map((c) => ({
              customer: c.name,
              phone: c.phone,
              lastMessage: whenText(c.lastAt),
              lastMessageFrom: c.lastDirection === "inbound" ? "them" : "the shop",
            }))
          : COULD_NOT_READ,
      quotesInWave:
        books.status === "fulfilled"
          ? seen(
              books.value.quotes.filter((q) => is(q.customer)),
              (q) => q.customer,
            ).map((q) => ({
              customer: q.customer,
              number: q.number,
              service: q.service,
              total: formatCents(q.totalCents),
              state: quoteState(q, ctx.now),
            }))
          : COULD_NOT_READ,
      invoicesInWave:
        invoices.status === "fulfilled"
          ? seen(
              invoices.value.filter((i) => i.status !== "DRAFT" && is(i.customer?.name)),
              (i) => i.customer?.name ?? "",
            ).map((i) => {
              const total = waveCents(i.total?.value);
              const due = waveCents(i.amountDue?.value);
              return {
                customer: i.customer?.name ?? null,
                invoiceNumber: i.invoiceNumber,
                total: total === null ? null : formatCents(total),
                stillDue: due === null ? null : formatCents(due),
                status: i.status,
              };
            })
          : COULD_NOT_READ,
      jobsHere:
        jobs.status === "fulfilled"
          ? seen(
              jobs.value.filter((j) => is(j.name)),
              (j) => j.name,
            ).map((j) => ({
              customer: j.name,
              car: j.vehicle,
              service: j.service,
              status: j.status,
              bookedFor: j.scheduledStart ? whenText(j.scheduledStart) : null,
            }))
          : COULD_NOT_READ,
      notesKept:
        notes.status === "fulfilled"
          ? notes.value
              .filter((n) => is(n.customerName))
              .map((n) => ({ about: n.customerName, note: n.body, written: whenText(n.createdAt) }))
          : COULD_NOT_READ,
      callsLogged:
        calls.status === "fulfilled"
          ? calls.value
              .filter((n) => is(n.customerName))
              .map((n) => ({ from: n.customerName, what: n.body, logged: whenText(n.createdAt) }))
          : COULD_NOT_READ,
    };
    return {
      found: names.size > 0,
      namesMatched: [...names].filter(Boolean),
      ...out,
      note: "Matched on the name only. If more than one name is listed under namesMatched they may be different people: say so. Appointments go back one year; messages are the recent conversations only; Wave records no car.",
    };
  },
};
