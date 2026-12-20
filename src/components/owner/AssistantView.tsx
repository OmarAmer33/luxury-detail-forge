import { Fragment, useEffect, useRef, type FormEvent, type KeyboardEvent } from "react";
import { Link } from "@tanstack/react-router";
import { QUOTE_VIEW_PATH } from "@/lib/assistant/contract";
import { Chip } from "./OwnerShell";

export type AssistantLine = { id: string; role: "owner" | "assistant"; body: string };

export const ASSISTANT_STARTERS = [
  "What's on today?",
  "Who still needs confirming?",
  "What does a full detail cost on an SUV?",
] as const;

/**
 * The Ask screen. It only shows and collects: every message goes out through
 * onSend, which is also the door a spoken message will use.
 */
export function AssistantView({
  lines,
  status,
  draft,
  onDraft,
  onSend,
  onNew,
  waitingFor,
  failed,
  online,
  due = [],
  remindersUnreadable = false,
}: {
  remindersUnreadable?: boolean;
  /** Reminders he asked for whose time has come. */
  due?: { id: string; text: string; when: string }[];
  lines: AssistantLine[];
  status: "pending" | "error" | "success";
  draft: string;
  onDraft: (text: string) => void;
  onSend: (text: string) => void;
  onNew: () => void;
  /** His message while the answer is being looked up. */
  waitingFor: string | null;
  failed: boolean;
  online: boolean;
}) {
  const end = useRef<HTMLDivElement>(null);
  const busy = waitingFor !== null;
  const canSend = online && !busy && draft.trim().length > 0;

  // Keep the newest message in view, the way a conversation reads.
  // On the next frame, so it lands after the frame's own scroll restore.
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const scroller = end.current?.closest("[data-owner-scroll]");
      if (scroller) scroller.scrollTop = scroller.scrollHeight;
    });
    return () => cancelAnimationFrame(frame);
  }, [lines.length, waitingFor, failed]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (canSend) onSend(draft.trim());
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      if (canSend) onSend(draft.trim());
    }
  };
  const empty = status === "success" && lines.length === 0 && !busy;

  return (
    <div className="mx-auto flex min-h-full max-w-xl flex-col gap-4">
      <header>
        <h1 className="text-3xl font-bold">Ask</h1>
        <p className="mt-1 text-base text-section-dark-fg/70">
          Ask what's on, who's waiting, or what a service costs, or tell it to keep a note, set a
          reminder or block out time. Say "undo that" to take a change back. Anything to do with a
          customer's appointment waits for your yes. Anything it has no answer for is written down
          and passed on.
        </p>
      </header>

      {status === "pending" && <p className="text-lg">Loading…</p>}
      {status === "error" && (
        <p role="alert" className="rounded-2xl border-2 border-red p-4 text-lg">
          Couldn't load your last conversation. You can still ask below.
        </p>
      )}

      {remindersUnreadable && (
        <p role="alert" className="text-lg">
          Your reminders could not be read just now. Reload before relying on this screen.
        </p>
      )}
      {due.length > 0 && (
        <section
          aria-label="Reminders due"
          className="flex flex-col gap-2 rounded-2xl border-2 border-star-gold p-4"
        >
          <h2 className="text-base font-bold">Reminders due</h2>
          <ul className="flex flex-col gap-2">
            {due.map((r) => (
              <li key={r.id} className="text-lg break-words">
                {r.text}
                <span className="block text-sm text-section-dark-fg/70">Set for {r.when}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {empty && (
        <div className="flex flex-col gap-3">
          <p className="text-base font-semibold text-section-dark-fg/80">Try one of these</p>
          <div className="flex flex-col items-start gap-3">
            {ASSISTANT_STARTERS.map((q) => (
              <Chip
                key={q}
                type="button"
                disabled={!online}
                onClick={() => onSend(q)}
                className="text-left disabled:opacity-50"
              >
                {q}
              </Chip>
            ))}
          </div>
        </div>
      )}

      <ol aria-label="Conversation" className="flex flex-col gap-3">
        {lines.map((l) => (
          <Bubble key={l.id} role={l.role} body={l.body} />
        ))}
        {waitingFor !== null && <Bubble role="owner" body={waitingFor} />}
      </ol>
      {busy && (
        <p role="status" className="text-base text-section-dark-fg/70">
          Working on it…
        </p>
      )}
      {failed && (
        <p role="alert" className="rounded-2xl border-2 border-red p-4 text-lg">
          That didn't send. Your message is still in the box below.
        </p>
      )}
      {lines.length > 0 && !busy && (
        <button
          type="button"
          onClick={onNew}
          className="min-h-12 self-start rounded-xl px-1 text-base font-semibold text-section-dark-fg/70 underline underline-offset-4"
        >
          Start a new conversation
        </button>
      )}
      <div ref={end} />

      <form
        onSubmit={submit}
        className="sticky -bottom-6 -mx-4 mt-auto -mb-6 flex flex-col gap-2 border-t border-border-dark bg-section-dark px-4 pt-3 pb-4"
      >
        {!online && (
          <p role="status" className="text-sm font-semibold text-star-gold">
            Offline. You can't ask right now. What you've typed stays in the box.
          </p>
        )}
        {/* A hold-to-talk button goes in this row, before Send, and hands its words to onSend. */}
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-2">
          <label htmlFor="assistant-box" className="sr-only">
            Your question
          </label>
          <textarea
            id="assistant-box"
            rows={2}
            value={draft}
            onChange={(e) => onDraft(e.target.value)}
            onKeyDown={onKey}
            enterKeyHint="send"
            maxLength={2000}
            placeholder="Ask, or say what to do"
            className="max-h-40 min-h-14 w-full min-w-0 resize-none rounded-xl border-2 border-border-dark bg-transparent px-3 py-3 text-lg text-section-dark-fg placeholder:text-section-dark-fg/40"
          />
          <button
            type="submit"
            disabled={!canSend}
            className="min-h-14 shrink-0 rounded-xl bg-section-dark-fg px-5 text-lg font-bold text-section-dark disabled:opacity-50"
          >
            Ask
          </button>
        </div>
      </form>
    </div>
  );
}

function Bubble({ role, body }: { role: "owner" | "assistant"; body: string }) {
  const mine = role === "owner";
  return (
    <li className={`flex ${mine ? "justify-end" : "justify-start"}`}>
      <div
        data-assistant-role={role}
        className={`max-w-[88%] min-w-0 rounded-2xl px-4 py-3 text-lg break-words whitespace-pre-wrap ${
          mine
            ? "bg-section-dark-fg text-section-dark"
            : "border-2 border-border-dark text-section-dark-fg"
        }`}
      >
        <span className="sr-only">{mine ? "You asked: " : "Answer: "}</span>
        {mine ? body : <WithQuoteLinks body={body} />}
      </div>
    </li>
  );
}

/**
 * The answer's text, with the address of a quote to look over turned into a
 * button that opens it. The page only shows the quote: it sends nothing.
 */
function WithQuoteLinks({ body }: { body: string }) {
  const parts: { text: string; questionId?: string }[] = [];
  let at = 0;
  for (const m of body.matchAll(QUOTE_VIEW_PATH)) {
    const start = m.index ?? 0;
    if (start > at) parts.push({ text: body.slice(at, start) });
    parts.push({ text: m[0], questionId: m[0].slice(m[0].lastIndexOf("/") + 1) });
    at = start + m[0].length;
  }
  if (at < body.length) parts.push({ text: body.slice(at) });
  return (
    <>
      {parts.map((p, i) =>
        p.questionId ? (
          <Link
            key={i}
            to="/app/quote/$questionId"
            params={{ questionId: p.questionId }}
            data-quote-link
            className="my-1 flex min-h-12 items-center justify-center rounded-xl border-2 border-section-dark-fg px-4 font-bold underline"
          >
            Open the quote
          </Link>
        ) : (
          <Fragment key={i}>{p.text}</Fragment>
        ),
      )}
    </>
  );
}
