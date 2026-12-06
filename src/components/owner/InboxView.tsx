import { AlertTriangle, CheckCircle2, Clock, FileText, Lock, Phone, PhoneOff } from "lucide-react";
import { useEffect, useState } from "react";
import {
  cleanReply,
  isOverdue,
  MAX_REPLY_CHARS,
  NO_ACCESS_READ,
  NO_ACCESS_SEND,
  openQuoteFor,
  SEND_LOCKED,
  telHref,
  waitingLabel,
  waitingMinutes,
  type Conversation,
  type Message,
  type OpenQuote,
  type ThreadResult,
} from "@/lib/owner/inbox";
import { timeOfDay } from "@/lib/owner/time";
import { BigButton, BottomSheet } from "./OwnerShell";

export type InboxActions = {
  loadThread: (c: Conversation) => Promise<ThreadResult>;
  /** Called only from the Send button. */
  sendReply: (c: Conversation, text: string) => Promise<{ sent: boolean; reason?: string }>;
};

function when(iso: string, now: number) {
  const min = Math.floor((now - Date.parse(iso)) / 60000);
  if (min < 60) return `${Math.max(min, 0)} min ago`;
  if (min < 1440) return `${Math.floor(min / 60)} hr ago`;
  return `${Math.floor(min / 1440)} d ago`;
}

export function CallsNotSetUp() {
  return (
    <div className="mt-4 flex items-start gap-3 rounded-2xl border border-border-dark p-4 text-base">
      <PhoneOff className="mt-0.5 h-5 w-5 shrink-0 text-section-dark-fg/60" aria-hidden />
      <p className="text-section-dark-fg/80">
        Call tracking isn't set up yet. Calls to the shop number aren't recorded here, so missed
        calls won't show.
      </p>
    </div>
  );
}

export function InboxView({
  conversations,
  now,
  openQuotes,
  actions,
  offline,
  onOpenQuote,
  sendingEnabled,
}: {
  sendingEnabled: boolean;
  conversations: Conversation[];
  now: number;
  openQuotes: OpenQuote[];
  actions: InboxActions;
  offline: boolean;
  onOpenQuote?: () => void;
}) {
  const [open, setOpen] = useState<Conversation | null>(null);
  const waiting = conversations.filter((c) => waitingMinutes(c, now) !== null).length;
  return (
    <div>
      <h1 className="text-3xl font-bold">Inbox</h1>
      <p className="mt-1 text-lg text-section-dark-fg/70">
        {conversations.length === 0
          ? "No messages yet."
          : waiting === 0
            ? "Everyone has a reply."
            : `${waiting} waiting for a reply`}
      </p>
      <CallsNotSetUp />
      {conversations.length > 0 && (
        <ul className="mt-5 space-y-3">
          {conversations.map((c) => {
            const w = waitingMinutes(c, now);
            const late = isOverdue(c, now);
            const quote = openQuoteFor(c, openQuotes);
            return (
              <li key={c.id}>
                <button
                  type="button"
                  onClick={() => setOpen(c)}
                  className={`w-full rounded-2xl border-2 p-4 text-left ${late ? "border-red" : "border-border-dark"}`}
                >
                  <span className="grid grid-cols-[minmax(0,1fr)_auto] gap-3">
                    <span className="min-w-0 truncate text-xl font-bold">{c.name}</span>
                    <span className="shrink-0 text-sm text-section-dark-fg/60">
                      {when(c.lastAt, now)}
                    </span>
                  </span>
                  <span className="mt-1 line-clamp-2 block text-base break-words text-section-dark-fg/80">
                    {c.lastDirection === "outbound" ? "You: " : ""}
                    {c.preview || "(no text)"}
                  </span>
                  <span className="mt-2 flex flex-wrap items-center gap-2 text-sm font-bold">
                    {w === null ? (
                      <span className="flex items-center gap-1 text-section-dark-fg/60">
                        <CheckCircle2 className="h-4 w-4" aria-hidden /> Answered
                      </span>
                    ) : late ? (
                      <span className="flex items-center gap-1 rounded-full bg-red px-2 py-0.5 text-section-dark-fg">
                        <AlertTriangle className="h-4 w-4" aria-hidden /> Over an hour ·{" "}
                        {waitingLabel(w)}
                      </span>
                    ) : (
                      <span className="flex items-center gap-1 text-star-gold">
                        <Clock className="h-4 w-4" aria-hidden /> {waitingLabel(w)}
                      </span>
                    )}
                    {quote && (
                      <span className="flex items-center gap-1 rounded-full border border-border-dark px-2 py-0.5">
                        <FileText className="h-4 w-4" aria-hidden /> Quote open · {quote.label}
                      </span>
                    )}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {open && (
        <Thread
          c={open}
          now={now}
          quote={openQuoteFor(open, openQuotes)}
          actions={actions}
          offline={offline}
          sendingEnabled={sendingEnabled}
          onClose={() => setOpen(null)}
          {...(onOpenQuote ? { onOpenQuote } : {})}
        />
      )}
    </div>
  );
}

function Thread({
  c,
  now,
  quote,
  actions,
  offline,
  sendingEnabled,
  onClose,
  onOpenQuote,
}: {
  sendingEnabled: boolean;
  c: Conversation;
  now: number;
  quote: OpenQuote | null;
  actions: InboxActions;
  offline: boolean;
  onClose: () => void;
  onOpenQuote?: () => void;
}) {
  const [msgs, setMsgs] = useState<Message[] | null>(null);
  const [failed, setFailed] = useState<false | "error" | "denied">(false);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<false | "error" | "denied">(false);
  useEffect(() => {
    let live = true;
    actions.loadThread(c).then(
      (r) => {
        if (!live) return;
        if (r.access === "denied") setFailed("denied");
        else setMsgs(r.messages);
      },
      () => live && setFailed("error"),
    );
    return () => {
      live = false;
    };
    // load once per opened conversation
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [c.id]);
  const reply = cleanReply(text);
  async function onSend() {
    if (!reply || sending || offline || !sendingEnabled) return;
    setSending(true);
    setSendError(false);
    try {
      const r = await actions.sendReply(c, reply);
      if (!r.sent) {
        setSendError(r.reason === "no_access" ? "denied" : "error");
        return;
      }
      setMsgs((m) => [
        ...(m ?? []),
        {
          id: `local-${Date.now()}`,
          direction: "outbound",
          body: reply,
          at: new Date().toISOString(),
        },
      ]);
      setText("");
    } catch {
      setSendError("error");
    } finally {
      setSending(false);
    }
  }
  return (
    <BottomSheet open title={c.name} onClose={onClose}>
      <div className="grid grid-cols-2 gap-3">
        {c.phone ? (
          <a
            href={telHref(c.phone)}
            className="flex min-h-14 items-center justify-center gap-2 rounded-xl border-2 border-border-dark text-lg font-bold"
          >
            <Phone className="h-5 w-5" aria-hidden /> Call back
          </a>
        ) : (
          <p className="flex min-h-14 items-center justify-center text-base text-section-dark-fg/60">
            No phone number
          </p>
        )}
        {quote && onOpenQuote ? (
          <button
            type="button"
            onClick={onOpenQuote}
            className="flex min-h-14 items-center justify-center gap-2 rounded-xl border-2 border-border-dark text-lg font-bold"
          >
            <FileText className="h-5 w-5" aria-hidden /> Open quote
          </button>
        ) : (
          <span />
        )}
      </div>
      {quote && (
        <p className="mt-3 text-base text-section-dark-fg/80">Quote open · {quote.label}</p>
      )}
      <div className="mt-4 space-y-2" aria-live="polite">
        {failed === "denied" ? (
          <p className="text-base font-semibold text-star-gold">{NO_ACCESS_READ}</p>
        ) : failed ? (
          <p className="text-base">Couldn't load this conversation. Close and try again.</p>
        ) : msgs === null ? (
          <p className="text-base">Loading…</p>
        ) : msgs.length === 0 ? (
          <p className="text-base">No text messages in this conversation.</p>
        ) : (
          msgs.map((m) => (
            <div
              key={m.id}
              className={`max-w-[85%] rounded-2xl px-4 py-2 text-base break-words ${m.direction === "outbound" ? "ml-auto bg-red text-section-dark-fg" : "border border-border-dark"}`}
            >
              <p className="whitespace-pre-wrap">{m.body}</p>
              <p className="mt-1 text-xs opacity-70">
                {m.direction === "outbound" ? "You · " : ""}
                {now - Date.parse(m.at) < 86_400_000
                  ? timeOfDay(Date.parse(m.at))
                  : when(m.at, now)}
              </p>
            </div>
          ))
        )}
      </div>
      <label htmlFor="inbox-reply" className="mt-5 block text-base font-semibold">
        Reply by text
      </label>
      <textarea
        id="inbox-reply"
        value={text}
        onChange={(e) => setText(e.target.value)}
        maxLength={MAX_REPLY_CHARS}
        rows={3}
        className="mt-2 w-full rounded-xl border-2 border-border-dark bg-transparent p-3 text-lg"
      />
      {sendError && (
        <p role="alert" className="mt-2 text-base font-semibold text-red-soft">
          {sendError === "denied"
            ? NO_ACCESS_SEND
            : "Didn't send. Nothing went to the customer — try again."}
        </p>
      )}
      <BigButton
        type="button"
        className="mt-3"
        disabled={!reply || sending || offline || !sendingEnabled}
        onClick={onSend}
      >
        {!sendingEnabled ? (
          <span className="flex items-center justify-center gap-2">
            <Lock className="h-5 w-5 shrink-0" aria-hidden /> {SEND_LOCKED}
          </span>
        ) : offline ? (
          "Offline — can't send"
        ) : sending ? (
          "Sending…"
        ) : (
          "Send text"
        )}
      </BigButton>
      <p className="mt-2 text-sm text-section-dark-fg/60">
        {sendingEnabled
          ? "Nothing sends until you tap Send."
          : "This is a preview copy of the app, so sending is switched off and no customer can be texted from here."}
      </p>
    </BottomSheet>
  );
}
