// THE ONLY place a quote may ever be sent from. One importer is allowed and
// nothing else (ESLint + tests/owner-quotes.test.ts): the assistant's confirm
// bridge, src/server/assistant/writes.server.ts, which runs it only after the
// owner's recorded yes to a question that showed the lines, the total and the
// address. No webhook, reconciliation or scheduled job may reach this file.
//
// Order, and none of it may move:
//   1. the switch (QUOTES_SEND_ENABLED on topeliteauto.com), before anything
//   2. the blockers: every line names a product on his list and carries his
//      list price or a figure he stated himself, State Tax only, no hold, and
//      a discount that leaves the total at zero or more
//   3. the send gate's list, so a refused address creates nothing in Wave
//   4. the single-use token, bound to the owner and the exact quote
//   5. find the customer in Wave, or add them
//   6. write the quote in Wave as a draft, with no deposit asked for, dated
//      today (shop time) and valid for QUOTE_VALID_DAYS; then every figure
//      Wave worked out is compared with what he was shown, line by line: the
//      price, the amount after any discount, the tax and the line total, then
//      the discount, the tax and the total. One cent out anywhere and the
//      draft comes out again (figureMismatch)
//   7. approve it: approving takes it out of draft ("Saved" in Wave), which
//      is when the customer's page for it is live; it reaches nobody and an
//      approved quote can still be deleted.
//   8. Wave's own link to the quote (viewUrl) is read and checked (waveLink).
//      No usable link: nothing is emailed and the quote is left saved in Wave.
//   9. the app's own email goes, once, through the send gate, carrying that
//      link exactly as Wave gave it. WAVE NEVER EMAILS A QUOTE FROM HERE: until
//      1 Jan 2027 it did, and the button in Wave's email went through a
//      tracking redirect that failed, so no customer could open a quote.
//  10. the quote is marked as sent in Wave (estimateMarkSent), which reaches
//      nobody, so Wave and every reader of lastSentAt show it as sent. If that
//      fails twice the email has still gone: it is reported as sent, with a
//      line telling him to mark it in Wave.
// An unclear answer is "unsure" and nothing is ever sent again for it. A quote
// that was written and then not sent is taken out again.
//
// sendQuoteAgain emails a quote the customer already has, once more: same
// switch, list and single-use token, then a fresh read, and it goes only if
// Wave still has it open, to the same address, at the same total, with a
// usable link. Afterwards it moves the quote's sent time in Wave to now
// (estimateMarkSent again), so the gone-quiet clock starts over; nothing else
// on the quote changes.
//
// This file can create a customer and a quote, approve that quote, mark it as
// sent and remove its own unsent quote. It has no invoice, payment, deposit,
// refund or product call, and no call that makes Wave email anybody, and must
// never gain one.
import {
  STATE_TAX_ID,
  STATE_TAX_RATE,
  lineFigures,
  quoteHash,
  quoteValidDays,
  quoteAgainHash,
  replacesNote,
  sendBlockers,
  totals,
  type QuoteDiscount,
  type QuoteLine,
  type QuoteReplaces,
  type VehicleSize,
} from "@/lib/owner/quotes";
import { waveLink } from "@/lib/owner/wave-link";
import {
  QUOTE_EMAIL_FROM,
  QUOTE_EMAIL_REPLY_TO,
  quoteEmail,
  type QuoteEmail,
} from "@/lib/owner/quote-email";
import { addDays, nyWall } from "@/lib/owner/time";
import type { ServiceHold } from "@/lib/owner/holds";
import { clearEmail, isRefused, sendEmail } from "@/server/outbound/send-gate.server";
import { quoteSendingEnabled } from "./quote-switch.server";
import { consumeSendToken, type TokenStore } from "./quote-token.server";
import { WAVE_BUSINESS_ID, WAVE_TIMEOUT_MS, waveRead } from "./wave.server";

const GATEWAY = "https://connector-gateway.lovable.dev/waveapps/graphql/public";

export type SendResult =
  | {
      sent: true;
      estimateId: string;
      number: string | null;
      /** The address in the email: Wave's own, exactly as Wave gave it. */
      link: string;
      /** Something he should know although it went: Wave could not be marked as sent. */
      note?: string;
    }
  | {
      sent: false;
      reason:
        | "disabled"
        | "blocked"
        | "held_back"
        | "bad_token"
        | "not_connected"
        | "failed"
        | "unsure";
      /** Plain words for the owner: what Wave said, or what may be left behind. */
      detail?: string;
    };

/** refused: Wave definitely did not do it. unclear: no way to tell. */
type Changed<T> =
  | { kind: "ok"; data: T }
  | { kind: "refused"; reason: string }
  | { kind: "unclear"; reason: string };

/** Everything this file asks of Wave. Tests hand in their own. */
export type QuoteWave = {
  /** The id of the Wave customer with this email address, or null. Throws when Wave can't be read. */
  findCustomer(email: string): Promise<string | null>;
  change<T>(document: string, variables: Record<string, unknown>): Promise<Changed<T>>;
  /** One quote as Wave has it right now, or null when it is not there. Throws when Wave can't be read. */
  readQuote(estimateId: string): Promise<{
    status: string;
    number: string | null;
    totalCents: number | null;
    email: string | null;
    /** Wave's own link to the quote as the customer sees it. */
    viewUrl?: string | null;
    customerName?: string | null;
    /** The last day it is good for, YYYY-MM-DD. */
    dueDate?: string | null;
    items?: { name: string; cents: number | null }[];
    discountCents?: number | null;
    taxCents?: number | null;
  } | null>;
  /** The app's own email carrying the quote's link. One attempt, through the send gate. */
  email(mail: QuoteMail): Promise<"sent" | "held_back" | "failed" | "unclear">;
};
export type QuoteMail = QuoteEmail & { estimateId: string; to: string };

/** Said when Wave has no usable link for a quote: nothing is emailed and the quote stays in Wave. */
export const noLink = (number: string | null) =>
  `Wave gave no link for ${number ? `quote ${number}` : "that quote"}, so nothing was emailed. The quote is saved in Wave.`;
/** Said after a quote that did go, when Wave could not be marked as sent. */
export const NOT_MARKED =
  "It was emailed, but Wave still shows it as saved. Mark it as sent in Wave.";
/** How Wave is told the quote went: the link was shared; failing that, plainly marked as sent. */
/** Said when it was emailed again but Wave kept the earlier sent time. */
export const AGAIN_NOT_MARKED =
  "Wave still shows the earlier date it was sent, so it may show as gone quiet sooner than it should.";
export const MARK_METHODS = ["SHARED_LINK", "MARKED_SENT"] as const;

type Errs = { message?: string | null }[] | null | undefined;
const said = (errors: Errs, fallback: string) => errors?.[0]?.message?.trim() || fallback;

/**
 * The only status a quote is emailed from on this path. A DRAFT is not out of
 * draft yet, and anything later means it has already been somewhere.
 */
export const SENDABLE_STATUS = "APPROVED";
/**
 * The statuses a quote may be emailed again from: saved, sent or seen. Never a
 * draft (Wave refuses it), and never one that is accepted, turned into a
 * bill, expired, rejected or deleted.
 */
export const AGAIN_STATUSES: readonly string[] = ["APPROVED", "SENT", "VIEWED"];

/** A Wave money value, which can carry thousands separators, as cents. */
const waveCents = (value: string | null | undefined): number | null => {
  const n = Number((value ?? "").replace(/,/g, ""));
  return value && Number.isFinite(n) ? Math.round(n * 100) : null;
};
const dollars = (cents: number) => `$${(cents / 100).toFixed(2)}`;

type Money = { value: string | null } | null | undefined;
/** What Wave says it wrote, as it comes back from the create. */
export type WaveWritten = {
  total?: Money;
  subtotal?: Money;
  discountTotal?: Money;
  taxTotal?: Money;
  items?:
    | {
        unitPrice?: string | null;
        quantity?: string | null;
        product?: { id?: string | null } | null;
        subtotal?: Money;
        total?: Money;
        taxes?:
          | { amount?: Money; salesTax?: { id?: string | null; rate?: string | null } | null }[]
          | null;
      }[]
    | null;
};

/**
 * The first figure on the quote Wave wrote that is not, to the cent, the
 * figure he was shown, in plain words; or null when every one agrees. Each
 * line is checked on its own, so a tax worked out wrongly on one line is
 * caught even when the totals happen to agree. A figure Wave did not give
 * back counts as not agreeing: nothing is assumed.
 */
export function figureMismatch(
  lines: QuoteLine[],
  discount: QuoteDiscount | null,
  wave: WaveWritten,
): string | null {
  const shown = totals(lines, discount);
  const each = lineFigures(lines, discount);
  const got = (m: Money) => waveCents(m?.value);
  const say = (c: number | null) => (c === null ? "nothing it would say" : dollars(c));
  const off = (what: string, wave_: number | null, ours: number) =>
    wave_ === ours
      ? null
      : `Wave has ${what} as ${say(wave_)}, not the ${dollars(ours)} you were shown`;
  const items = wave.items ?? [];
  if (items.length !== lines.length)
    return `Wave wrote ${items.length} ${items.length === 1 ? "line" : "lines"}, not the ${lines.length} you were shown`;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const item = items[i];
    const ours = each[i];
    if (!line || !item || !ours) return "Wave's lines could not be read";
    const name = `the ${line.name} line`;
    if (item.product?.id !== line.productId) return `Wave wrote a different item on ${name}`;
    if (Number(item.quantity ?? NaN) !== line.quantity)
      return `Wave wrote a different quantity on ${name}`;
    const taxes = item.taxes ?? [];
    // State Tax or nothing, on every line, as Wave itself wrote it.
    if (taxes.some((t) => t.salesTax?.id !== STATE_TAX_ID))
      return `Wave put a tax other than State Tax on ${name}`;
    if (taxes.length !== (line.taxId === STATE_TAX_ID ? 1 : 0))
      return `Wave did not put exactly the tax you were shown on ${name}`;
    if (taxes.some((t) => Number(t.salesTax?.rate ?? NaN) !== STATE_TAX_RATE))
      return `Wave's State Tax rate on ${name} is not 6.625%`;
    const tax = taxes.reduce<number | null>((sum, t) => {
      const c = got(t.amount);
      return sum === null || c === null ? null : sum + c;
    }, 0);
    const wrong =
      off(`the price on ${name}`, waveCents(item.unitPrice), line.unitCents ?? 0) ??
      off(`${name} after the discount`, got(item.subtotal), ours.net) ??
      off(`the tax on ${name}`, tax, ours.tax) ??
      off(`the total of ${name}`, got(item.total), ours.total);
    if (wrong) return wrong;
  }
  return (
    off("the discount", got(wave.discountTotal), shown.discount) ??
    off("the tax", got(wave.taxTotal), shown.tax) ??
    off("the total", got(wave.total), shown.total)
  );
}

export async function sendQuote(input: {
  store: TokenStore;
  ownerId: string;
  token: string;
  lines: QuoteLine[];
  /** Money off, only when he asked for it. */
  discount?: QuoteDiscount | null;
  /**
   * The earlier quote this one takes the place of. It is printed on the new
   * quote; the earlier one is not touched, changed or deleted here.
   */
  replaces?: QuoteReplaces | null;
  email: string;
  customerName: string;
  holds: readonly ServiceHold[];
  flag: string | undefined;
  host: string | null;
  wave?: QuoteWave;
  /** The size he gave, when he gave one. The email says it and nothing else about the vehicle. */
  size?: VehicleSize | null;
  /** The QUOTE_VALID_DAYS setting; read from the environment when left out. */
  validDays?: string | undefined;
  /** The moment it is written; now when left out. */
  now?: number;
}): Promise<SendResult> {
  if (!quoteSendingEnabled(input.flag, input.host)) return { sent: false, reason: "disabled" };
  const discount = input.discount ?? null;
  const blockers = sendBlockers(input.lines, input.email, input.holds, discount);
  if (blockers.length) return { sent: false, reason: "blocked", detail: blockers.join(" ") };
  // Every line names a product on his list. Its price is that list's, or his
  // own stated figure, which the assistant has read back to him as his.
  if (input.lines.some((l) => !l.productId || (l.source !== "catalog" && l.source !== "owner")))
    return { sent: false, reason: "blocked" };
  const shown = totals(input.lines, discount);
  if (shown.total < 0) return { sent: false, reason: "blocked" };
  // The send gate, before the token is used up: a refusal is not a send.
  const cleared = await clearEmail({ kind: "quote", to: [input.email] });
  if (cleared.refused) return { sent: false, reason: "held_back" };
  const replaces = input.replaces ?? null;
  const hash = await quoteHash(input.lines, input.email, discount, replaces);
  const ok = await consumeSendToken(input.store, {
    id: input.token,
    ownerId: input.ownerId,
    quoteHash: hash,
  });
  if (!ok) return { sent: false, reason: "bad_token" };
  const wave = input.wave ?? liveWave();
  if (!wave) return { sent: false, reason: "not_connected" };

  // Dated here, not left to Wave: unset, Wave makes a quote valid only until
  // the day it is written.
  const written = nyWall(input.now ?? Date.now()).date;
  const validUntil = addDays(
    written,
    quoteValidDays(input.validDays ?? process.env["QUOTE_VALID_DAYS"]),
  );

  let customerId: string | null;
  try {
    customerId = await wave.findCustomer(input.email);
  } catch {
    return { sent: false, reason: "failed", detail: "Wave couldn't be read. Nothing was changed." };
  }
  if (!customerId) {
    const made = await wave.change<{
      customerCreate: { didSucceed: boolean; inputErrors: Errs; customer: { id: string } | null };
    }>(
      "mutation($input:CustomerCreateInput!){ customerCreate(input:$input){ didSucceed inputErrors{ message } customer{ id } } }",
      { input: { businessId: WAVE_BUSINESS_ID, name: input.customerName, email: input.email } },
    );
    if (made.kind === "unclear")
      return {
        sent: false,
        reason: "unsure",
        detail: `Wave gave no clear answer. ${input.customerName} may have been added to Wave as a customer. No quote was written.`,
      };
    if (made.kind === "refused" || !made.data.customerCreate.didSucceed)
      return {
        sent: false,
        reason: "failed",
        detail:
          made.kind === "refused"
            ? made.reason
            : said(made.data.customerCreate.inputErrors, "Wave would not add the customer."),
      };
    customerId = made.data.customerCreate.customer?.id ?? null;
    if (!customerId)
      return {
        sent: false,
        reason: "failed",
        detail: "Wave added no customer. No quote was written.",
      };
  }

  const wrote = await wave.change<{
    estimateCreate: {
      didSucceed: boolean;
      inputErrors: Errs;
      estimate: ({ id: string; estimateNumber: string | null } & WaveWritten) | null;
    };
  }>(
    "mutation($input:EstimateCreateInput!){ estimateCreate(input:$input){ didSucceed inputErrors{ message } estimate{ id estimateNumber items{ product{ id } quantity unitPrice subtotal{ value } total{ value } taxes{ amount{ value } salesTax{ id rate } } } subtotal{ value } discountTotal{ value } taxTotal{ value } total{ value } } } }",
    {
      input: {
        businessId: WAVE_BUSINESS_ID,
        customerId,
        status: "DRAFT",
        // No deposit is ever asked for from here.
        depositStatus: "DISABLED",
        estimateDate: written,
        dueDate: validUntil,
        // Said on the quote itself when it takes the place of an earlier one.
        ...(replaces ? { memo: replacesNote(replaces) } : {}),
        items: input.lines.map((l) => ({
          productId: l.productId,
          quantity: String(l.quantity),
          unitPrice: ((l.unitCents ?? 0) / 100).toFixed(2),
          // State Tax or nothing. sendBlockers has already refused any other.
          taxes: l.taxId === STATE_TAX_ID ? [{ salesTaxId: STATE_TAX_ID }] : [],
        })),
        ...(discount
          ? {
              discounts: [
                discount.kind === "amount"
                  ? {
                      discountType: "FIXED",
                      name: "Discount",
                      amount: (discount.cents / 100).toFixed(2),
                    }
                  : {
                      discountType: "PERCENTAGE",
                      name: "Discount",
                      percentage: String(discount.percent),
                    },
              ],
            }
          : {}),
      },
    },
  );
  if (wrote.kind === "unclear")
    return {
      sent: false,
      reason: "unsure",
      detail:
        "Wave gave no clear answer. An unsent quote may be sitting in Wave. Nothing was emailed.",
    };
  if (wrote.kind === "refused" || !wrote.data.estimateCreate.didSucceed)
    return {
      sent: false,
      reason: "failed",
      detail:
        wrote.kind === "refused"
          ? wrote.reason
          : said(wrote.data.estimateCreate.inputErrors, "Wave would not write the quote."),
    };
  const estimate = wrote.data.estimateCreate.estimate;
  if (!estimate?.id)
    return {
      sent: false,
      reason: "unsure",
      detail: "Wave wrote the quote but gave no number for it. Nothing was emailed. Check Wave.",
    };

  const number = estimate.estimateNumber?.trim() || null;
  // Written but not going anywhere: take the unsent quote out again.
  const takeOut = async () => {
    const gone = await wave.change<{ estimateDelete: { didSucceed: boolean } }>(
      "mutation($input:EstimateDeleteInput!){ estimateDelete(input:$input){ didSucceed inputErrors{ message } } }",
      { input: { estimateId: estimate.id } },
    );
    return gone.kind === "ok" && gone.data.estimateDelete.didSucceed
      ? "The unsent quote was taken out of Wave again."
      : `An unsent quote${number ? ` ${number}` : ""} is sitting in Wave. Delete it there.`;
  };

  // What Wave wrote has to be what he said yes to, line by line and in total.
  const wrong = figureMismatch(input.lines, discount, estimate);
  if (wrong)
    return {
      sent: false,
      reason: "failed",
      detail: `${wrong}, so it was not emailed. ${await takeOut()}`,
    };

  // Wave will not email a draft. Nothing has been emailed at this point, so
  // whatever the answer is, an unapproved quote can safely come out again.
  const approved = await wave.change<{
    estimateApprove: {
      didSucceed: boolean;
      inputErrors: Errs;
      estimate: { status: string | null; viewUrl?: string | null } | null;
    };
  }>(
    "mutation($input:EstimateApproveInput!){ estimateApprove(input:$input){ didSucceed inputErrors{ message } estimate{ id status viewUrl } } }",
    { input: { estimateId: estimate.id } },
  );
  const status =
    approved.kind === "ok" && approved.data.estimateApprove.didSucceed
      ? (approved.data.estimateApprove.estimate?.status ?? null)
      : null;
  if (status !== SENDABLE_STATUS)
    return {
      sent: false,
      reason: "failed",
      detail: `Wave would not take the quote out of draft, so it was not emailed. ${await takeOut()}`,
    };

  // Wave's own link to the quote. Read again once if the approval gave none.
  let link =
    approved.kind === "ok" ? (approved.data.estimateApprove.estimate?.viewUrl ?? null) : null;
  if (!waveLink(link)) {
    try {
      link = (await wave.readQuote(estimate.id))?.viewUrl ?? null;
    } catch {
      link = null;
    }
  }
  const mail = waveLink(link)
    ? quoteEmail({
        customer: input.customerName,
        number,
        size: input.size ?? null,
        items: input.lines.map((l) => ({ name: l.name, cents: (l.unitCents ?? 0) * l.quantity })),
        discountCents: shown.discount,
        taxCents: shown.tax,
        totalCents: shown.total,
        validUntil,
        link,
      })
    : null;
  // No link that is Wave's own: a broken email is worse than none. The quote stays in Wave.
  if (!mail || !waveLink(link)) return { sent: false, reason: "failed", detail: noLink(number) };

  const went = await wave.email({ ...mail, estimateId: estimate.id, to: input.email });
  if (went === "sent") {
    // The email has gone. Marking it in Wave reaches nobody, so it may be tried twice.
    const marked = await markSent(wave, estimate.id, input.now ?? Date.now());
    return {
      sent: true,
      estimateId: estimate.id,
      number,
      link,
      ...(marked ? {} : { note: NOT_MARKED }),
    };
  }
  if (went === "unclear")
    return {
      sent: false,
      reason: "unsure",
      detail: `The email service gave no clear answer. Quote${number ? ` ${number}` : ""} is in Wave and may or may not have been emailed. Check with the customer before sending anything again.`,
    };
  return {
    sent: false,
    reason: went === "held_back" ? "held_back" : "failed",
    detail:
      went === "held_back"
        ? await takeOut()
        : `The email service would not take it, so it was not emailed. ${await takeOut()}`,
  };
}

/**
 * Marks a quote as sent in Wave at the given moment. It reaches nobody (proven
 * on the shop's test record, 1 Jan 2027: SHARED_LINK was taken first time, set
 * the sent time to the one given, and a second call moved it). True once Wave
 * takes it.
 */
async function markSent(wave: QuoteWave, estimateId: string, at: number): Promise<boolean> {
  const sentAt = new Date(at).toISOString();
  for (const sendMethod of MARK_METHODS) {
    const mark = await wave.change<{
      estimateMarkSent: { didSucceed: boolean; inputErrors: Errs };
    }>(
      "mutation($input:EstimateMarkSentInput!){ estimateMarkSent(input:$input){ didSucceed inputErrors{ message } estimate{ id status lastSentAt } } }",
      { input: { estimateId, sendMethod, sentAt } },
    );
    if (mark.kind === "ok" && mark.data.estimateMarkSent.didSucceed) return true;
  }
  return false;
}

/**
 * Emails a quote the customer already has, once more: the app's own email with
 * Wave's link, never Wave's. The quote is read, and if it still stands as he
 * was shown, the one email goes through the gate. Then its sent time in Wave
 * is moved to now, which reaches nobody: the gone-quiet clock reads that time,
 * and a customer who was just emailed again must not look weeks quiet.
 * Nothing else on the quote is touched.
 */
export async function sendQuoteAgain(input: {
  store: TokenStore;
  ownerId: string;
  token: string;
  estimateId: string;
  email: string;
  totalCents: number;
  flag: string | undefined;
  host: string | null;
  wave?: QuoteWave;
  /** The moment it goes; now when left out. */
  now?: number;
}): Promise<SendResult> {
  if (!quoteSendingEnabled(input.flag, input.host)) return { sent: false, reason: "disabled" };
  const cleared = await clearEmail({ kind: "quote", to: [input.email] });
  if (cleared.refused) return { sent: false, reason: "held_back" };
  const ok = await consumeSendToken(input.store, {
    id: input.token,
    ownerId: input.ownerId,
    quoteHash: await quoteAgainHash(input.estimateId, input.email, input.totalCents),
  });
  if (!ok) return { sent: false, reason: "bad_token" };
  const wave = input.wave ?? liveWave();
  if (!wave) return { sent: false, reason: "not_connected" };
  let now: Awaited<ReturnType<QuoteWave["readQuote"]>>;
  try {
    now = await wave.readQuote(input.estimateId);
  } catch {
    return { sent: false, reason: "failed", detail: "Wave couldn't be read. Nothing was sent." };
  }
  if (!now) return { sent: false, reason: "failed", detail: "That quote is no longer in Wave." };
  if (!AGAIN_STATUSES.includes(now.status))
    return {
      sent: false,
      reason: "failed",
      detail: "Wave no longer has that quote as open, so it was not sent again.",
    };
  if (
    now.totalCents !== input.totalCents ||
    now.email?.trim().toLowerCase() !== input.email.trim().toLowerCase()
  )
    return {
      sent: false,
      reason: "failed",
      detail: "That quote has changed in Wave since you were asked. Nothing was sent.",
    };
  const link = now.viewUrl ?? null;
  const mail = waveLink(link)
    ? quoteEmail({
        customer: now.customerName ?? "",
        number: now.number,
        items: now.items ?? [],
        discountCents: now.discountCents ?? 0,
        taxCents: now.taxCents ?? null,
        totalCents: input.totalCents,
        validUntil: now.dueDate ?? null,
        link,
      })
    : null;
  if (!mail || !waveLink(link))
    return { sent: false, reason: "failed", detail: noLink(now.number) };
  const went = await wave.email({ ...mail, estimateId: input.estimateId, to: input.email });
  if (went === "sent") {
    const moved = await markSent(wave, input.estimateId, input.now ?? Date.now());
    return {
      sent: true,
      estimateId: input.estimateId,
      number: now.number,
      link,
      ...(moved ? {} : { note: AGAIN_NOT_MARKED }),
    };
  }
  if (went === "unclear")
    return {
      sent: false,
      reason: "unsure",
      detail:
        "The email service gave no clear answer, so it may or may not have been emailed again.",
    };
  return went === "held_back"
    ? { sent: false, reason: "held_back" }
    : { sent: false, reason: "failed", detail: "The email service would not take it." };
}

/** The live link to Wave, or null when it is not linked here. */
function liveWave(): QuoteWave | null {
  const lovableKey = process.env["LOVABLE_API_KEY"];
  const connectionKey = process.env["WAVEAPPS_API_KEY"];
  if (!lovableKey || !connectionKey) return null;
  // Bound on purpose: the live server refuses a fetch called on another object.
  const call = globalThis.fetch.bind(globalThis);
  return {
    async findCustomer(email) {
      const want = email.trim().toLowerCase();
      for (let page = 1; page <= 20; page++) {
        const data = await waveRead<{
          business: {
            customers: {
              pageInfo: { totalPages: number };
              edges: { node: { id: string; email: string | null } }[];
            };
          };
        }>(
          "query($id:ID!,$page:Int!){ business(id:$id){ customers(page:$page,pageSize:100){ pageInfo{totalPages} edges{node{ id email }}}}}",
          { id: WAVE_BUSINESS_ID, page },
        );
        const hit = data.business.customers.edges.find(
          (e) => e.node.email?.trim().toLowerCase() === want,
        );
        if (hit) return hit.node.id;
        if (page >= data.business.customers.pageInfo.totalPages) break;
      }
      return null;
    },
    async readQuote(estimateId) {
      const data = await waveRead<{
        business: {
          estimate: {
            status: string;
            estimateNumber: string | null;
            dueDate: string | null;
            viewUrl: string | null;
            total: { value: string | null } | null;
            taxTotal: { value: string | null } | null;
            discountTotal: { value: string | null } | null;
            customer: { name: string | null; email: string | null } | null;
            items:
              | {
                  product: { name: string | null } | null;
                  unitPrice: string | null;
                  quantity: string | null;
                }[]
              | null;
          } | null;
        } | null;
      }>(
        "query($id:ID!,$e:ID!){ business(id:$id){ estimate(id:$e){ status estimateNumber dueDate viewUrl total{ value } taxTotal{ value } discountTotal{ value } customer{ name email } items{ product{ name } unitPrice quantity } } } }",
        { id: WAVE_BUSINESS_ID, e: estimateId },
      );
      const e = data.business?.estimate;
      if (!e) return null;
      return {
        status: e.status,
        number: e.estimateNumber?.trim() || null,
        totalCents: waveCents(e.total?.value),
        email: e.customer?.email?.trim() || null,
        viewUrl: e.viewUrl?.trim() || null,
        customerName: e.customer?.name?.trim() || null,
        dueDate: e.dueDate,
        items: (e.items ?? []).flatMap((i) => {
          const name = i.product?.name?.trim();
          const unit = waveCents(i.unitPrice);
          const qty = Number(i.quantity ?? NaN);
          return name
            ? [
                {
                  name,
                  cents: unit !== null && Number.isFinite(qty) ? Math.round(unit * qty) : null,
                },
              ]
            : [];
        }),
        discountCents: waveCents(e.discountTotal?.value),
        taxCents: waveCents(e.taxTotal?.value),
      };
    },
    async change<T>(document: string, variables: Record<string, unknown>): Promise<Changed<T>> {
      let res: Response;
      try {
        res = await call(GATEWAY, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${lovableKey}`,
            "X-Connection-Api-Key": connectionKey,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ query: document, variables }),
          signal: AbortSignal.timeout(WAVE_TIMEOUT_MS),
        });
      } catch {
        return { kind: "unclear", reason: "No answer from Wave" };
      }
      const text = await res.text().catch(() => "");
      if (res.status >= 400 && res.status < 500) {
        console.error(`[quote-send] refused [${res.status}]: ${text.slice(0, 500)}`);
        return {
          kind: "refused",
          reason:
            res.status === 401 || res.status === 403
              ? "Wave says this app may not write quotes in your books."
              : `Wave turned it down (${res.status}).`,
        };
      }
      if (!res.ok) {
        console.error(`[quote-send] unclear [${res.status}]: ${text.slice(0, 500)}`);
        return { kind: "unclear", reason: `Wave had a problem (${res.status})` };
      }
      let body: {
        data?: T;
        errors?: { message?: string; extensions?: { code?: string } }[];
      } | null;
      try {
        body = JSON.parse(text);
      } catch {
        return { kind: "unclear", reason: "Wave's answer couldn't be read" };
      }
      if (body?.errors?.length) {
        console.error(`[quote-send] errors: ${JSON.stringify(body.errors).slice(0, 500)}`);
        const definite = body.errors.every((e) =>
          /VALIDATION|BAD_USER_INPUT|UNAUTH|FORBIDDEN/i.test(e.extensions?.code ?? ""),
        );
        return definite
          ? { kind: "refused", reason: body.errors[0]?.message ?? "Wave turned it down." }
          : { kind: "unclear", reason: "Wave reported a problem part-way" };
      }
      if (!body?.data) return { kind: "unclear", reason: "Wave's answer was empty" };
      return { kind: "ok", data: body.data };
    },
    async email(mail) {
      // The shop's own sending service, the one its other emails use. No key: nothing goes.
      const apiKey = process.env["RESEND_API_KEY"];
      if (!apiKey) return "failed";
      let res: Awaited<ReturnType<typeof sendEmail>>;
      try {
        res = await sendEmail({
          kind: "quote",
          apiKey,
          timeoutMs: WAVE_TIMEOUT_MS,
          ref: mail.estimateId,
          fetch: call,
          payload: {
            from: QUOTE_EMAIL_FROM,
            to: [mail.to],
            reply_to: QUOTE_EMAIL_REPLY_TO,
            subject: mail.subject,
            text: mail.text,
            html: mail.html,
          },
        });
      } catch {
        return "unclear";
      }
      if (isRefused(res)) return "held_back";
      if (res.ok) return "sent";
      const text = await res.text().catch(() => "");
      console.error(`[quote-send] email not sent [${res.status}]: ${text.slice(0, 500)}`);
      return res.status >= 500 ? "unclear" : "failed";
    },
  };
}
