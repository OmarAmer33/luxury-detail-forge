import { useState } from "react";
import {
  TEST_MODE_LABEL,
  heldCountLine,
  kindWords,
  refusalWords,
  testModeLines,
  type SendListStatus,
} from "@/lib/messaging/send-allowlist";
import { formatAgo } from "@/lib/owner/time";

/**
 * The full account of test mode, in Account: what it means in his words, and
 * every message it held back, so one that did not arrive is never a mystery.
 * It is a setting, not a fault, so it is drawn plain: no red, no warning mark.
 * Nothing shows while test mode is off and nothing was held back.
 */
export function TestModeNote({
  status,
  failed = false,
  now,
}: {
  status?: SendListStatus | undefined;
  /** The read failed: say so rather than look as if nothing was held back. */
  failed?: boolean;
  now: number;
}) {
  const [open, setOpen] = useState(false);
  if (!status)
    return failed ? (
      <p className="text-sm text-app-muted">
        Couldn't check whether test mode is on. Pull down to try again.
      </p>
    ) : null;
  const lines = testModeLines(status);
  if (lines.length === 0) return null;
  const held = heldCountLine(status);
  return (
    <section
      aria-labelledby="test-mode-heading"
      data-test-mode={status.on ? "on" : "off"}
      className="rounded-2xl border-2 border-app-line p-4"
    >
      <h2 id="test-mode-heading" className="text-sm font-bold text-app-muted uppercase">
        {TEST_MODE_LABEL}
      </h2>
      {lines.map((line, i) => (
        <p key={line} className={i === 0 ? "mt-2 text-lg font-semibold" : "mt-2 text-base"}>
          {line}
        </p>
      ))}
      {held && (
        <p className="mt-2 text-base" data-test-mode-held>
          {held}
        </p>
      )}
      {status.refusals.length > 0 && (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          className="mt-2 min-h-12 w-full rounded-xl border-2 border-app-line px-4 text-base font-semibold"
        >
          {open ? "Hide them" : "See which"}
        </button>
      )}
      {open && (
        <ul className="mt-3 flex flex-col gap-3">
          {status.refusals.map((r) => (
            <li
              key={r.id}
              data-send-refusal={r.id}
              className="min-w-0 border-t border-app-line pt-3"
            >
              <p className="text-lg font-bold break-words">{kindWords(r.kind)}</p>
              <p className="text-lg break-all">To {r.destination}</p>
              <p className="text-base font-semibold">{refusalWords(r.reason)}. Nothing was sent.</p>
              <p className="text-sm text-app-muted">
                {formatAgo(r.lastAt, now)}
                {r.times > 1 ? ` · held back ${r.times} times` : ""}
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
