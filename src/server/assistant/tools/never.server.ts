// Things the assistant never does, whatever it is told. Each has a name so
// the model can recognise the request, and a reason so he is told why. None
// has any way to run: there is no code behind them to reach.
import { z } from "zod";
import type { NeverTool } from "../registry.server";

const never = (name: string, description: string, reason: string): NeverTool => ({
  name,
  description,
  permission: "never",
  reason,
  schema: z.object({}),
  parameters: { type: "object", properties: {}, required: [], additionalProperties: false },
});

export const NEVER_TOOLS: readonly NeverTool[] = [
  never(
    "move_money_out",
    "Refund a customer, pay someone, or move money out in any way. Never done: call it to get the reason to give him.",
    "Money going out is never done from here. A refund or a payment out is yours to make in Wave, where you can see exactly what leaves.",
  ),
  never(
    "change_price_list",
    "Change, add or remove a price on his price list. Never done: call it to get the reason to give him.",
    "Prices are never changed from here. Your price list lives in Wave and only you change it there, so a quote can never carry a figure you did not set.",
  ),
  never(
    "change_automatic_messages",
    "Change, pause or switch on the automatic messages customers get. Never done: call it to get the reason to give him.",
    "The automatic messages are never changed from here. A mistake there writes to every customer at once and cannot be taken back.",
  ),
  never(
    "change_texting_registration",
    "Change the registration that lets the shop text customers. Never done: call it to get the reason to give him.",
    "The texting registration is never touched from here. If it is changed wrongly the shop's texts stop arriving, and it may need to be approved again before delivery resumes.",
  ),
  never(
    "delete_customer",
    "Delete a customer or their record. Never done: call it to get the reason to give him.",
    "A customer is never deleted from here. Their messages, appointments and history go with them and cannot be brought back.",
  ),
  never(
    "issue_invoice",
    "Turn a quote into an invoice, or write or send an invoice. Never done: call it to get the reason to give him.",
    "An invoice is never issued from here. It asks a customer for money, so you issue it yourself from the job's screen or in Wave.",
  ),
  never(
    "take_deposit",
    "Ask a customer for a deposit, or record one as taken. Never done: call it to get the reason to give him.",
    "A deposit is never asked for or recorded from here. Money coming in is recorded by you on the job's screen, where you can see the amount.",
  ),
  never(
    "charge_card",
    "Charge a customer's card or take a payment. Never done: call it to get the reason to give him.",
    "A card is never charged from here. Taking a payment is yours to do, with the customer in front of you or in Wave.",
  ),
  never(
    "void_quote",
    "Void, cancel or withdraw a quote that was already sent. Never done: call it to get the reason to give him.",
    "A sent quote is not voided from here. Wave has no way to void a quote: it can only delete one for good, or edit it, which puts it back to unsent under a new number. If a quote is wrong, I can send a new one that says it replaces it, and the old one stays in your books as it was sent. Tell me what the new one should say.",
  ),
  never(
    "refund_customer",
    "Refund a customer in full or in part. Never done: call it to get the reason to give him.",
    "A refund is never made from here. It is money going out, and you make it in Wave, where you can see exactly what leaves.",
  ),
];
