// What the app is set to text on its own, said in his words for Account. Pure.
// It follows the live switches (ownerSendingState reads the same ones the send
// paths read), so it is true whichever way they are set, and with or without
// test mode. A switch that is off is a setting, never worded as a fault.
import { WELCOME_EMAIL_LINE } from "./appointment-email";

export type TextsSetting = {
  /** Automatic booking texts to customers. */
  texts: boolean;
  /** The scheduled check that sends reminders has run recently. */
  reminders: boolean;
  /** Test mode: anything not on its list is held back. */
  testList: boolean;
  /** The text to the shop's own phone when a website booking lands. */
  shopText: boolean;
  /** The texts to the shop's own phone about things left waiting. */
  nudges: boolean;
};

export type SettingRow = { when: string; answer: string };
export type TextsSettingWords = {
  customers: { lead: string; rows: SettingRow[]; notes: string[] };
  shop: { lead: string; rows: SettingRow[] };
};

export const TEXTS_SETTING_HEADING = "Texts that go on their own";

const yesNo = (on: boolean) => (on ? "Yes" : "No");

export function textsSettingWords(s: TextsSetting): TextsSettingWords {
  const held = s.texts && s.testList;
  // While test mode holds them, no row may read as if a customer gets a text.
  const answer = (on: boolean) => (!on ? "No" : held ? "Held by test mode" : "Yes");
  const lead = !s.texts
    ? "Customers are not texted automatically. That is how the app is set, not something broken."
    : held
      ? "Automatic texts to customers are switched on, but test mode is holding them, so no real customer gets one yet. When test mode comes off, they start going."
      : "Customers are texted automatically. That is how the app is set.";
  const notes: string[] = [];
  if (s.texts) {
    notes.push("Only customers who agreed to texts when they booked get one.");
    if (!s.reminders)
      notes.push(
        "Reminders are part of the same setting, but the check that sends them hasn't run lately, so none are going right now.",
      );
  } else notes.push("So don't count on a customer having had a text. If they need to know, call.");
  notes.push(WELCOME_EMAIL_LINE);
  notes.push("These can't be changed from this screen. Ask and it is switched for you.");
  return {
    customers: {
      lead,
      rows: [
        { when: "When they book on the website", answer: answer(s.texts) },
        { when: "When you confirm a job", answer: answer(s.texts) },
        { when: "When you move or decline a job", answer: answer(s.texts) },
        {
          when: "A reminder the day before and that morning",
          answer: answer(s.texts && s.reminders),
        },
      ],
      notes,
    },
    shop: {
      lead: "Texts to your own phone. Also a setting, not a fault.",
      rows: [
        { when: "When a booking comes in from the website", answer: yesNo(s.shopText) },
        { when: "When something has been left waiting on you", answer: yesNo(s.nudges) },
      ],
    },
  };
}
