import { AddSquareIcon, ShareIcon } from "./ShareIcon";
import { BigButton } from "./OwnerShell";

export function InstallGuide({ installed, onDone }: { installed: boolean; onDone: () => void }) {
  if (installed)
    return (
      <div className="mx-auto flex max-w-md flex-col gap-4 py-6">
        <h1 className="text-3xl font-bold">You're all set</h1>
        <p className="text-lg text-section-dark-fg/80">
          This app is already on your home screen. Open it from there any time.
        </p>
        <BigButton onClick={onDone}>Go to Today</BigButton>
      </div>
    );
  const steps = [
    {
      icon: <ShareIcon />,
      title: "Tap the Share button",
      body: "It's at the bottom of the screen in Safari: a square with an arrow pointing up.",
    },
    {
      icon: <AddSquareIcon />,
      title: "Tap “Add to Home Screen”",
      body: "Scroll down the list if you don't see it straight away, then tap Add.",
    },
    {
      icon: (
        <img
          src="/app/icons/apple-touch-icon.png"
          alt=""
          width={40}
          height={40}
          className="h-10 w-10 rounded-lg border border-border-dark"
        />
      ),
      title: "Open it from your home screen",
      body: "Look for the Top Elite icon. From then on, open the app from there.",
    },
  ];
  return (
    <div className="mx-auto flex max-w-md flex-col gap-6 py-4">
      <div className="flex flex-col gap-2">
        <h1 className="text-3xl font-bold">Put the app on your home screen</h1>
        <p className="text-lg text-section-dark-fg/80">
          It then opens like any other app, full screen, with one tap.
        </p>
      </div>
      <ol className="flex flex-col gap-4">
        {steps.map((s, i) => (
          <li
            key={s.title}
            className="grid grid-cols-[2.75rem_minmax(0,1fr)] gap-4 rounded-2xl border border-border-dark p-4"
          >
            <span className="flex h-11 w-11 items-center justify-center rounded-full bg-section-dark-fg text-xl font-bold text-section-dark">
              {i + 1}
            </span>
            <div className="flex min-w-0 flex-col gap-2">
              <div className="flex items-center gap-3">
                <span className="text-section-dark-fg">{s.icon}</span>
                <h2 className="text-lg font-bold">{s.title}</h2>
              </div>
              <p className="text-base text-section-dark-fg/75">{s.body}</p>
            </div>
          </li>
        ))}
      </ol>
      <BigButton variant="ghost" onClick={onDone}>
        Done — or do this later
      </BigButton>
      <p className="text-sm text-section-dark-fg/60">
        You can come back to these steps any time from Account at the top of the screen.
      </p>
    </div>
  );
}
