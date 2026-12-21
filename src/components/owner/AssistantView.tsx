import {
  Fragment,
  useEffect,
  useRef,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { Link } from "@tanstack/react-router";
import { QUOTE_VIEW_PATH } from "@/lib/assistant/contract";
import {
  ASK_OPENING,
  ASK_STARTERS,
  askSendingLine,
  type AskSending,
} from "@/lib/owner/ask-opening";
import { Chip, Headline } from "./OwnerShell";

export type AssistantLine = { id: string; role: "owner" | "assistant"; body: string };

export const ASSISTANT_STARTERS = ASK_STARTERS;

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
  sending = null,
  quoteCard,
}: {
  /** Draws a quote he was asked about inside the answer; without it, a link to the quote. */
  quoteCard?: (questionId: string) => ReactNode;
  /** What can really leave right now; null while it is being read. */
  sending?: AskSending | null;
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
        <Headline first="Ask" />
        <p className="mt-3 text-base text-app-muted">{ASK_OPENING}</p>
        {askSendingLine(sending) && (
          <p className="mt-2 text-base font-semibold text-app-muted">{askSendingLine(sending)}</p>
        )}
      </header>

      {status === "pending" && <p className="text-lg">Loading…</p>}
      {status === "error" && (
        <p role="alert" className="rounded-2xl border-2 border-app-red p-4 text-lg">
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
          className="flex flex-col gap-2 rounded-2xl border-2 border-app-gold p-4"
        >
          <h2 className="text-base font-bold">Reminders due</h2>
          <ul className="flex flex-col gap-2">
            {due.map((r) => (
              <li key={r.id} className="text-lg break-words">
                {r.text}
                <span className="block text-sm text-app-muted">Set for {r.when}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {empty && (
        <div className="flex flex-col gap-3">
          <p className="text-base font-semibold text-app-muted">Try one of these</p>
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
          <Bubble key={l.id} role={l.role} body={l.body} quoteCard={quoteCard} />
        ))}
        {waitingFor !== null && <Bubble role="owner" body={waitingFor} />}
      </ol>
      {busy && (
        <p role="status" className="text-base text-app-muted">
          Working on it…
        </p>
      )}
      {failed && (
        <p role="alert" className="rounded-2xl border-2 border-app-red p-4 text-lg">
          That didn't send. Your message is still in the box below.
        </p>
      )}
      {lines.length > 0 && !busy && (
        <button
          type="button"
          onClick={onNew}
          className="min-h-12 self-start rounded-xl px-1 text-base font-semibold text-app-muted underline underline-offset-4"
        >
          Start a new conversation
        </button>
      )}
      <div ref={end} />

      <form
        onSubmit={submit}
        className="sticky -bottom-6 -mx-4 mt-auto -mb-6 flex flex-col gap-2 border-t border-app-line bg-app-bg px-4 pt-3 pb-4"
      >
        {!online && (
          <p role="status" className="text-sm font-semibold text-app-gold-text">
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
            className="max-h-40 min-h-14 w-full min-w-0 resize-none rounded-xl border-2 border-app-line bg-transparent px-3 py-3 text-lg text-app-text placeholder:text-app-muted"
          />
          <button
            type="submit"
            disabled={!canSend}
            className="min-h-14 shrink-0 rounded-xl bg-app-text px-5 text-lg font-bold text-app-bg disabled:opacity-50"
          >
            Ask
          </button>
        </div>
      </form>
    </div>
  );
}

function Bubble({
  role,
  body,
  quoteCard,
}: {
  role: "owner" | "assistant";
  body: string;
  quoteCard?: ((questionId: string) => ReactNode) | undefined;
}) {
  const mine = role === "owner";
  return (
    <li className={`flex ${mine ? "justify-end" : "justify-start"}`}>
      <div
        data-assistant-role={role}
        className={`max-w-[88%] min-w-0 rounded-2xl px-4 py-3 text-lg break-words whitespace-pre-wrap ${
          mine ? "bg-app-text text-app-bg" : "border border-app-line bg-app-surface text-app-text"
        }`}
      >
        <span className="sr-only">{mine ? "You asked: " : "Answer: "}</span>
        {mine ? body : <WithQuoteLinks body={body} quoteCard={quoteCard} />}
      </div>
    </li>
  );
}

/**
 * The answer's text, with the address of a quote to look over turned into a
 * button that opens it. The page only shows the quote: it sends nothing.
 */
function WithQuoteLinks({
  body,
  quoteCard,
}: {
  body: string;
  quoteCard?: ((questionId: string) => ReactNode) | undefined;
}) {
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
        p.questionId && quoteCard ? (
          <Fragment key={i}>{quoteCard(p.questionId)}</Fragment>
        ) : p.questionId ? (
          <Link
            key={i}
            to="/app/quote/$questionId"
            params={{ questionId: p.questionId }}
            data-quote-link
            className="my-1 flex min-h-12 items-center justify-center rounded-xl border-2 border-app-text px-4 font-bold underline"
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
