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
];
