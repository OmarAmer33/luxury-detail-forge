import logo from "@/assets/logo-dark.png";
import { WELCOME_EMAIL_LINE } from "@/lib/owner/appointment-email";
import { BigButton } from "./OwnerShell";

/** What the app is really set to send right now, read from the same switches the send paths read. */
export type SendingState = {
  /** Automatic booking texts to customers. */
  texts: boolean;
  /** Replying to a customer text from the Inbox. */
  replies: boolean;
  /** The scheduled check that sends reminders has run recently. */
  reminders: boolean;
};

export const NOTHING_ON: SendingState = { texts: false, replies: false, reminders: false };

/**
 * The first-run lines. Every sentence must be true on the day he reads it, so
 * each one follows its real switch and only the state he actually has is
 * returned: he is never shown wording for a setting he doesn't have. Sending a
 * quote has no reachable path yet, so that line has a single wording.
 */
export function welcomeLines(on: SendingState): string[] {
  const lines = [
    "Website bookings land here. Tap Confirm and the job is confirmed in your CRM.",
    "Your Wave quotes are here, and you can price up a job. Sending a quote from here isn't switched on yet.",
    on.replies
      ? "Customer texts show up here, and you can reply."
      : "You can read customer texts here. Replying from here isn't switched on yet.",
  ];
  if (on.texts)
    lines.push(
      `Booking texts go to customers on their own: when they book, and when you confirm or move a job${
        on.reminders ? ", plus a reminder the day before and that morning" : ""
      }. They get an email from the appointments system at the same moments. Prices never go without you. Every text sent is listed under Account.`,
    );
  else if (on.replies)
    lines.push(
      `No text goes to a customer unless you tap Send, and no prices go out. ${WELCOME_EMAIL_LINE} Every text sent is listed under Account.`,
    );
  else lines.push(`This app sends no texts and no prices to your customers. ${WELCOME_EMAIL_LINE}`);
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
      <img src={logo} width={1920} height={539} alt="Top Elite Auto" className="h-auto w-36" />
      <h1 className="mt-4 text-3xl font-bold">Your shop, on your phone.</h1>
      <ul className="mt-4 space-y-3 text-lg leading-snug">
        {welcomeLines(sending).map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      <BigButton className="mt-6" onClick={onDone}>
        Show me
      </BigButton>
      {extra}
    </div>
  );
}
