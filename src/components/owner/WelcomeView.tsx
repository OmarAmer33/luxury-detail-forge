import logo from "@/assets/logo-dark.png";
import { BigButton } from "./OwnerShell";

/**
 * The promise on the first-run screen. It follows the real switch for booking
 * texts, so it is true on the day he reads it: while texts are off it says the
 * app sends nothing by itself; once they are on it says exactly which texts go
 * on their own. Either way a price never leaves without him.
 */
export const WELCOME_PROMISE = {
  textsOn: [
    "Booking texts go out on their own: when a booking comes in, when you confirm or move it, and a reminder the day before and that morning. Only to customers who asked for texts.",
    "A price never goes to a customer unless you tap Send.",
    "Every message this app sends is listed under Account, in Messages sent to customers. Nothing goes out that you can't see.",
  ],
  textsOff: [
    "Right now this app sends nothing to a customer by itself. Confirming a booking does not text them yet.",
    "A price never goes to a customer unless you tap Send.",
    "Every message this app sends is listed under Account, in Messages sent to customers. Nothing goes out that you can't see.",
  ],
} as const;

/** One-screen orientation, shown on first sign-in and from Help. */
export function WelcomeView({
  onDone,
  extra,
  textsOn,
}: {
  onDone: () => void;
  extra?: React.ReactNode;
  /** Whether booking texts are really switched on, read from the server. */
  textsOn: boolean;
}) {
  const promise = textsOn ? WELCOME_PROMISE.textsOn : WELCOME_PROMISE.textsOff;
  return (
    <div className="mx-auto flex min-h-full max-w-xl flex-col justify-center py-6">
      <img src={logo} width={1920} height={539} alt="Top Elite Auto" className="h-auto w-44" />
      <h1 className="mt-6 text-3xl font-bold">Your bookings, quotes and texts — on your phone.</h1>
      <ul className="mt-5 space-y-4 text-lg leading-snug">
        <li>Bookings from the website land here. Tap Confirm and the job goes in your diary.</li>
        <li>You can price up a job and send the quote from here too.</li>
        <li>Customer texts show up here, and you can answer them.</li>
        {promise.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      <BigButton className="mt-8" onClick={onDone}>
        Show me
      </BigButton>
      {extra}
    </div>
  );
}
