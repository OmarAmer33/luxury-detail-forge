import { AlertTriangle } from "lucide-react";
import { useState } from "react";
import {
  kindWords,
  refusalWords,
  sendListLine,
  type SendListStatus,
} from "@/lib/messaging/send-allowlist";
import { formatAgo } from "@/lib/owner/time";

/**
 * Says when the test list is on, and lists every message it held back, so a
 * message that did not arrive is never a mystery. Nothing shows while the list
 * is off and nothing was held back.
 */
export function SendListNotice({ status, now }: { status?: SendListStatus; now: number }) {
  const [open, setOpen] = useState(false);
  const line = sendListLine(status);
  if (!status || !line) return null;
  return (
    <section aria-label="Messages held back" className="rounded-2xl border-2 border-red p-4">
      <p className="flex items-start gap-2 text-lg font-bold" data-send-list-line>
        <AlertTriangle className="mt-1 h-5 w-5 shrink-0 text-red" aria-hidden />
        <span className="min-w-0">{line}</span>
      </p>
      {status.on && status.unreadable > 0 && (
        <p className="mt-1 text-base">
          {status.unreadable === 1
            ? "1 entry on the test list couldn't be read and is ignored."
            : `${status.unreadable} entries on the test list couldn't be read and are ignored.`}
        </p>
      )}
      {status.refusals.length > 0 && (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          className="mt-2 min-h-12 w-full rounded-xl border-2 border-border-dark px-4 text-base font-semibold"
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
              className="min-w-0 border-t border-border-dark pt-3"
            >
              <p className="text-lg font-bold break-words">{kindWords(r.kind)}</p>
              <p className="text-lg break-all">To {r.destination}</p>
              <p className="text-base font-semibold">{refusalWords(r.reason)}. Nothing was sent.</p>
              <p className="text-sm text-section-dark-fg/60">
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
