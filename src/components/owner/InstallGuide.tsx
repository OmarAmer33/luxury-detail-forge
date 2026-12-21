import { AddSquareIcon, ShareIcon } from "./ShareIcon";
import { BigButton } from "./OwnerShell";
import { Menu } from "lucide-react";
import { INSTALL_WORDS, type InstallKind } from "@/lib/owner/standalone";

export function InstallGuide({
  installed,
  kind = "unknown",
  onDone,
}: {
  installed: boolean;
  /** Which browser this is; left out, the words that work on either kind of phone. */
  kind?: Exclude<InstallKind, "installed">;
  onDone: () => void;
}) {
  if (installed)
    return (
      <div className="mx-auto flex max-w-md flex-col gap-4 py-6">
        <h1 className="text-3xl font-bold">You're all set</h1>
        <p className="text-lg text-app-muted">
          This app is already on your home screen. Open it from there any time.
        </p>
        <BigButton onClick={onDone}>Go to Today</BigButton>
      </div>
    );
  const steps = [
    {
      icon: kind === "ios-safari" ? <ShareIcon /> : <Menu className="h-6 w-6" aria-hidden />,
      title:
        kind === "ios-safari"
          ? "Tap the Share button"
          : kind === "android"
            ? "Open the browser's menu"
            : kind === "ios-other"
              ? "Open this page in Safari"
              : kind === "desktop"
                ? "Open it on your phone"
                : "Open Share or the menu",
      body: INSTALL_WORDS[kind].first,
    },
    {
      icon: <AddSquareIcon />,
      title: kind === "android" ? "Install or add it" : "Add it to the home screen",
      body: INSTALL_WORDS[kind].then,
    },
    {
      icon: (
        <img
          src="/app/icons/apple-touch-icon.png"
          alt=""
          width={40}
          height={40}
          className="h-10 w-10 rounded-lg border border-app-line"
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
        <p className="text-lg text-app-muted">
          It then opens like any other app, full screen, with one tap.
        </p>
      </div>
      <ol className="flex flex-col gap-4">
        {steps.map((s, i) => (
          <li
            key={s.title}
            className="grid grid-cols-[2.75rem_minmax(0,1fr)] gap-4 rounded-2xl border border-app-line p-4"
          >
            <span className="flex h-11 w-11 items-center justify-center rounded-full bg-app-text text-xl font-bold text-app-bg">
              {i + 1}
            </span>
            <div className="flex min-w-0 flex-col gap-2">
              <div className="flex items-center gap-3">
                <span className="text-app-text">{s.icon}</span>
                <h2 className="text-lg font-bold">{s.title}</h2>
              </div>
              <p className="text-base text-app-muted">{s.body}</p>
            </div>
          </li>
        ))}
      </ol>
      <BigButton variant="ghost" onClick={onDone}>
        Done — or do this later
      </BigButton>
      <p className="text-sm text-app-muted">
        You can come back to these steps any time from Account at the top of the screen.
      </p>
    </div>
  );
}
