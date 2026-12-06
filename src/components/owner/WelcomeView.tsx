import logo from "@/assets/logo-dark.png";
import { BigButton } from "./OwnerShell";

/** One-screen orientation, shown on first sign-in and from Help. */
export function WelcomeView({ onDone, extra }: { onDone: () => void; extra?: React.ReactNode }) {
  return (
    <div className="mx-auto flex min-h-full max-w-xl flex-col justify-center py-6">
      <img src={logo}
        width={1920}
        height={539} alt="Top Elite Auto" className="h-auto w-44" />
      <h1 className="mt-6 text-3xl font-bold">Your bookings, quotes and texts — on your phone.</h1>
      <ul className="mt-5 space-y-4 text-lg leading-snug">
        <li>Bookings from the website land here. Tap Confirm and the job goes in your diary.</li>
        <li>You can price up a job and send the quote from here too.</li>
        <li>Customer texts show up here, and you can answer them.</li>
        <li>Nothing goes to a customer unless you tap Send.</li>
      </ul>
      <BigButton className="mt-8" onClick={onDone}>
        Show me
      </BigButton>
      {extra}
    </div>
  );
}
