import { z } from "zod";
import { validCalendarDate } from "@/lib/owner/calendar";
import { notCustomer } from "@/lib/owner/not-customers";
import { formatCents } from "@/lib/owner/quotes";
import { nyWall } from "@/lib/owner/time";
import { waveCents } from "@/lib/owner/wave-map";
import type { LookTool } from "../registry.server";
import { dayText, whenText } from "./when";

const none = z.object({});

/** Who owes money, from Wave's invoices, plus finished jobs with no invoice yet. Looks only. */
export const owedTool: LookTool<z.infer<typeof none>> = {
  name: "money_owed",
  description:
    "What is outstanding and who owes it: every invoice in Wave with money still due, and finished jobs that have no invoice yet.",
  permission: "act",
  changes: false,
  schema: none,
  parameters: { type: "object", properties: {}, required: [], additionalProperties: false },
  async run(_args, ctx) {
    const invoices = await ctx.reads.invoices();
    let drafts = 0;
    let unreadable = 0;
    const owing: {
      customer: string;
      invoice: string | null;
      cents: number;
      due: string | null;
      overdue: boolean;
    }[] = [];
    for (const i of invoices) {
      // An invoice made out to one of our own test records is not money owed to him.
      if (notCustomer({ name: i.customer?.name, email: i.customer?.email })) continue;
      const cents = waveCents(i.amountDue?.value);
      if (cents === null) {
        unreadable++;
        continue;
      }
      if (cents <= 0) continue;
      if (i.status === "DRAFT") {
        drafts++;
        continue;
      }
      owing.push({
        customer: i.customer?.name ?? "No name on the invoice",
        invoice: i.invoiceNumber,
        cents,
        due: i.dueDate && validCalendarDate(i.dueDate) ? dayText(i.dueDate) : null,
        overdue: i.status === "OVERDUE",
      });
    }
    owing.sort((a, b) => b.cents - a.cents);
    // Jobs carry no amount of their own, so these are names only: never a figure.
    const jobs = await ctx.reads
      .jobs()
      .then((all) =>
        all
          .filter((j) => (j.status === "done" || j.status === "ready") && !j.invoiced)
          .map((j) => ({
            customer: j.name,
            car: j.vehicle,
            service: j.service,
            finished: j.doneAt ? whenText(j.doneAt) : null,
          })),
      )
      .catch(() => null);
    return {
      invoicesWithMoneyDue: owing.map((o) => ({
        customer: o.customer,
        invoiceNumber: o.invoice,
        stillDue: formatCents(o.cents),
        dueDate: o.due,
        overdue: o.overdue,
      })),
      invoicesWithMoneyDueCount: owing.length,
      totalStillDue: owing.length ? formatCents(owing.reduce((n, o) => n + o.cents, 0)) : null,
      finishedJobsWithNoInvoice: jobs ?? "The jobs could not be read just now.",
      notes: [
        "Amounts are what Wave says is still due on each invoice.",
        "A finished job with no invoice has no amount here: the app does not put a figure on it.",
        ...(drafts
          ? [
              `${drafts} draft ${drafts === 1 ? "invoice" : "invoices"} in Wave ${drafts === 1 ? "is" : "are"} left out: a draft has not gone to a customer.`,
            ]
          : []),
        ...(unreadable
          ? [
              `${unreadable} ${unreadable === 1 ? "invoice" : "invoices"} in Wave could not be read and ${unreadable === 1 ? "is" : "are"} left out.`,
            ]
          : []),
      ],
    };
  },
};

const date = z.string().refine(validCalendarDate, "a date as YYYY-MM-DD");
const period = z.object({ from: date, to: date });

/** Payments recorded in Wave between two days. Looks only. */
export const takenTool: LookTool<z.infer<typeof period>> = {
  name: "money_taken",
  description:
    "What was taken between two days, from the payments recorded in Wave: the total, how many payments, and each one.",
  permission: "act",
  changes: false,
  schema: period,
  parameters: {
    type: "object",
    properties: {
      from: { type: "string", description: "First day, YYYY-MM-DD, shop time." },
      to: {
        type: "string",
        description: "Last day, YYYY-MM-DD, shop time. The same day for one day.",
      },
    },
    required: ["from", "to"],
    additionalProperties: false,
  },
  async run(args, ctx) {
    if (args.to < args.from) throw new Error("The last day is before the first day.");
    const books = await ctx.reads.books();
    const inside = books.payments
      .filter((p) => {
        const day = nyWall(Date.parse(p.at)).date;
        return day >= args.from && day <= args.to;
      })
      .sort((a, b) => a.at.localeCompare(b.at));
    return {
      from: dayText(args.from),
      to: dayText(args.to),
      total: formatCents(inside.reduce((n, p) => n + p.amountCents, 0)),
      paymentCount: inside.length,
      payments: inside
        .slice(0, 60)
        .map((p) => ({ amount: formatCents(p.amountCents), on: whenText(p.at) })),
      notes: [
        ...books.moneyNotes,
        "Refunds recorded in Wave are not taken off this total. The Money screen shows them.",
        "Wave does not say here which customer a payment came from.",
      ],
    };
  },
};
