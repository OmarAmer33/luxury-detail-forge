import logo from "@/assets/logo-dark.png";
import { WELCOME_EMAIL_LINE } from "@/lib/owner/appointment-email";
import { BigButton } from "./OwnerShell";

/** What the app is really set to send right now, read from the same switches the send paths read. */
export type SendingState = {
  /** Automatic booking texts to customers. */
  texts: boolean;
  /** Replying to a customer text. */
  replies: boolean;
  /** The scheduled check that sends reminders has run recently. */
  reminders: boolean;
  /** Emailing a quote after his yes. */
  quotes: boolean;
  /** The test list is set: anything not on it is held back, whatever the switches say. */
  testList: boolean;
};

export const NOTHING_ON: SendingState = {
  texts: false,
  replies: false,
  reminders: false,
  quotes: false,
  testList: false,
};

/**
 * The first-run lines. Every sentence must be true on the day he reads it, so
 * each one follows its real switch and only the state he actually has is
 * returned: he is never shown wording for a setting he doesn't have. The test
 * list outranks every switch: while it is set nothing reaches a real customer,
 * so no line may say that it does.
 */
export function welcomeLines(on: SendingState): string[] {
  const anySend = on.texts || on.replies || on.quotes;
  const held = on.testList && anySend;
  const lines = [
    "Four tabs. Today: what's booked. Waiting: what needs you, with a count. Money: what you collected and the quotes still out.",
    "Ask is the quick way. Tell it in your own words: book a job, build a quote, note a call. It checks with you before anything reaches a customer.",
  ];
  const quote =
    "Quotes use your Wave price list or a figure you give. You see the whole quote first.";
  if (!on.quotes) lines.push(`${quote} Sending a quote isn't switched on yet.`);
  else if (held) lines.push(quote);
  else lines.push(`${quote} It's emailed only after your yes.`);

  if (held)
    lines.push(
      "Sending is in test mode: texts and quotes go only to approved test numbers and addresses, so no real customer gets one from this app yet. Today lists anything held back.",
    );
  else if (on.texts)
    lines.push(
      `Booking texts go on their own to customers who agreed to texts: when they book, and when you confirm, move or decline a job${
        on.reminders ? ", plus a reminder the day before and that morning" : ""
      }. ${on.replies ? "You can reply to a text from Waiting." : "Replying to a text isn't switched on yet."}${on.quotes ? "" : " No price goes out."}`,
    );
  else if (on.replies)
    lines.push(
      "No text goes to a customer unless you send it, and no price goes without your yes. You can reply to a text from Waiting.",
    );
  else
    lines.push(
      on.quotes
        ? "This app sends no texts to your customers, and no price goes without your yes. Replying to a text isn't switched on yet."
        : "This app sends no texts and no prices to your customers. Replying to a text isn't switched on yet.",
    );
  lines.push(
    anySend ? `${WELCOME_EMAIL_LINE} Everything sent is listed under Account.` : WELCOME_EMAIL_LINE,
  );
  return lines;
}

/** One-screen orientation, shown on first sign-in and from Help. */
export function WelcomeView({
  onDone,
  extra,
  sending,
}: {
  onDone: () => void;
  extra?: React.ReactNode;
  /** What is really switched on, read from the server. */
  sending: SendingState;
}) {
  return (
    <div className="mx-auto flex min-h-full max-w-xl flex-col justify-center py-4">
      <img src={logo} width={1920} height={539} alt="Top Elite Auto" className="h-auto w-28" />
      <h1 className="mt-2 text-3xl font-bold">Your shop, on your phone.</h1>
      <ul className="mt-3 space-y-2 text-base leading-snug">
        {welcomeLines(sending).map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      <BigButton className="mt-4" onClick={onDone}>
        Show me
      </BigButton>
      {extra}
    </div>
  );
}
