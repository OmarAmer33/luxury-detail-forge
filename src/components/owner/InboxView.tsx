import { CRM_NOT_CONNECTED_MESSAGES } from "@/lib/owner/crm-link";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  FileText,
  Lock,
  MessageCircle,
  Phone,
  PhoneOff,
} from "lucide-react";
import { useEffect, useId, useState } from "react";
import { itemKey } from "@/lib/owner/attention";
import { useAttention } from "@/lib/owner/use-attention";
import {
  SEND_HELD_BUTTON,
  sendHeldAfter,
  sendHeldNote,
  cleanReply,
  MAX_REPLY_CHARS,
  NO_ACCESS_READ,
  NO_ACCESS_SEND,
  openQuoteFor,
  replyUrgency,
  previewLead,
  standingLine,
  standingOf,
  unansweredSince,
  sendLockWords,
  sortConversations,
  INBOX_STATES,
  type SendingLock,
  telHref,
  waitingLabel,
  waitingMinutes,
  type Conversation,
  type Message,
  type OpenQuote,
  type ThreadResult,
} from "@/lib/owner/inbox";
import { formatAgo, timeOfDay } from "@/lib/owner/time";
import { useLiveClock } from "@/lib/owner/use-live-clock";
import { BigButton, BottomSheet } from "./OwnerShell";
import { CallButton } from "./CallButton";
import { CustomerName } from "./CustomerName";
import { matchesSearch, type ListSearch as ListSearchState } from "@/lib/owner/search";
import { ListSearch, activeFilter, useListSearch, type SearchFilter } from "./ListSearch";
import { NO_VEHICLE_ON_FILE, customerRef, type CustomerRef } from "@/lib/owner/customer";

export type InboxActions = {
  loadThread: (c: Conversation) => Promise<ThreadResult>;
  /** Called only from the final Send button after exact-message review. */
  sendReply: (
    c: Conversation,
    text: string,
  ) => Promise<{ sent: boolean; reason?: string; recorded?: boolean }>;
};

export function CallsNotSetUp() {
  const [visible, setVisible] = useState(true);
  if (!visible) return null;
  return (
    <div className="mt-4 flex items-start gap-3 rounded-2xl border border-border-dark p-4 text-base">
      <PhoneOff className="mt-0.5 h-5 w-5 shrink-0 text-section-dark-fg/60" aria-hidden />
      <p className="min-w-0 flex-1 text-section-dark-fg/80">
        Call tracking isn't set up yet. Calls to the shop number aren't recorded here, so missed
        calls won't show.
      </p>
      <button
        type="button"
        onClick={() => setVisible(false)}
        className="min-h-12 shrink-0 px-2 text-sm underline underline-offset-4"
      >
        Dismiss
      </button>
    </div>
  );
}

export function InboxView({
  conversations: unsorted,
  search: searchProp,
  onSearch,
  now,
  openQuotes,
  actions,
  offline,
  onOpenQuote,
  onOpenSent,
  initialOpenId,
  onInitialOpenUsed,
  sendingEnabled,
  sendingLock = "preview",
  onOpenCustomer,
  vehiclesKnown = true,
}: {
  /** False until the requests that carry cars have loaded: until then nothing is said about a car. */
  vehiclesKnown?: boolean;
  /** Which lock is on when sending is off, so the wording is true for this address. */
  sendingLock?: SendingLock;
  /** Called once the address's conversation has opened, so the address stops
   *  asking for it and it cannot reopen itself after he closes it. */
  onInitialOpenUsed?: () => void;
  sendingEnabled: boolean;
  /** Search kept in the address by the route; without it the screen keeps its own. */
  search?: ListSearchState;
  onSearch?: (next: ListSearchState) => void;
  onOpenCustomer?: (customer: CustomerRef) => void;
  conversations: Conversation[];
  now: number;
  openQuotes: OpenQuote[];
  actions: InboxActions;
  offline: boolean;
  onOpenQuote?: () => void;
  onOpenSent?: () => void;
  initialOpenId?: string;
}) {
  const clock = useLiveClock(now);
  // Longest wait first, on every path that reaches this screen.
  const conversations = sortConversations(unsorted);
  const [open, setOpen] = useState<Conversation | null>(null);
  const attention = useAttention();
  // Opening a waiting customer's thread is him seeing that message.
  useEffect(() => {
    const since = open ? unansweredSince(open) : null;
    if (open && since) attention.mark(itemKey.message(open.id, since));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  useEffect(() => {
    if (!initialOpenId) return;
    setOpen(conversations.find((c) => c.id === initialOpenId) ?? null);
    onInitialOpenUsed?.();
    // only when the requested conversation changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialOpenId]);
  const waiting = conversations.filter((c) => standingOf(c).state === "waiting").length;
  const automatic = conversations.filter((c) => standingOf(c).state === "automatic").length;
  // The line above counts every conversation. A search only narrows the list.
  const [search, setSearch] = useListSearch(searchProp, onSearch);
  const filters: SearchFilter[] = [
    { id: "waiting", label: INBOX_STATES.waiting, count: waiting },
    { id: "automatic", label: INBOX_STATES.automatic, count: automatic },
    {
      id: "answered",
      label: INBOX_STATES.answered,
      count: conversations.length - waiting - automatic,
    },
  ];
  const filter = activeFilter(search, filters);
  const matched = conversations.filter((c) => matchesSearch(search.q, { ...c, text: c.preview }));
  const listed = matched.filter((c) => !filter || standingOf(c).state === filter.id);
  return (
    <div>
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-3xl font-bold">Inbox</h1>
          <p className="mt-1 text-lg text-section-dark-fg/70">
            {conversations.length} {conversations.length === 1 ? "conversation" : "conversations"}
            {conversations.length > 0 && ` · ${waiting} waiting for a reply`}
          </p>
        </div>
        {onOpenSent && (
          <button
            type="button"
            onClick={onOpenSent}
            className="min-h-12 px-1 text-sm font-semibold underline underline-offset-4"
          >
            Sent to customers
          </button>
        )}
      </div>
      <ListSearch
        screen="Inbox"
        search={search}
        onChange={setSearch}
        filters={filters}
        shown={listed.length}
        total={conversations.length}
        elsewhere={matched.length - listed.length}
        one="conversation"
        many="conversations"
      />
      <CallsNotSetUp />
      {conversations.length === 0 ? (
        <section className="mt-5 rounded-2xl border-2 border-border-dark p-5 text-center">
          <MessageCircle className="mx-auto h-8 w-8 text-section-dark-fg/60" aria-hidden />
          <h2 className="mt-3 text-xl font-bold">No messages</h2>
          <p className="mt-2 text-base text-section-dark-fg/70">
            There are no text conversations to show.
          </p>
        </section>
      ) : (
        <ul className="mt-5 space-y-3">
          {listed.map((c) => {
            const w = waitingMinutes(c, clock);
            const state = standingOf(c).state;
            const line = standingLine(c);
            const urgency = replyUrgency(c, clock);
            const quote = openQuoteFor(c, openQuotes);
            const tone =
              urgency === "urgent"
                ? "border-red"
                : urgency === "watch"
                  ? "border-star-gold"
                  : "border-border-dark";
            return (
              <li key={c.id} className={`rounded-2xl border-2 p-4 ${tone}`}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <CustomerName
                      customer={customerRef(c)}
                      {...(onOpenCustomer ? { onOpen: onOpenCustomer } : {})}
                      disabled={offline}
                      className="text-xl"
                    />
                    {(c.vehicle || vehiclesKnown) && (
                      <p className="mt-1 text-base text-section-dark-fg/70">
                        {c.vehicle ?? NO_VEHICLE_ON_FILE}
                      </p>
                    )}
                  </div>
                  <CallButton name={c.name} phone={c.phone} />
                </div>
                <button type="button" onClick={() => setOpen(c)} className="mt-2 w-full text-left">
                  <span className="line-clamp-2 block text-base break-words text-section-dark-fg/80">
                    {previewLead(c)}
                    {c.preview || "(no text)"}
                  </span>
                  {line && (
                    <span
                      data-standing={state}
                      className="mt-2 block text-base font-semibold break-words"
                    >
                      {line}
                    </span>
                  )}
                  <span className="mt-3 flex flex-wrap items-center gap-2 text-sm font-bold">
                    {state === "automatic" ? (
                      <span className="flex items-center gap-1 text-section-dark-fg/70">
                        <Clock className="h-4 w-4" aria-hidden /> {INBOX_STATES.automatic} ·{" "}
                        {formatAgo(c.lastAt, clock)}
                      </span>
                    ) : w === null ? (
                      <span className="flex items-center gap-1 text-success">
                        <CheckCircle2 className="h-4 w-4" aria-hidden /> Answered ·{" "}
                        {formatAgo(c.lastAt, clock)}
                      </span>
                    ) : urgency === "urgent" ? (
                      <span className="flex items-center gap-1 rounded-full bg-red px-2 py-1 text-section-dark-fg">
                        <AlertTriangle className="h-4 w-4" aria-hidden /> {waitingLabel(w)}
                      </span>
                    ) : urgency === "watch" ? (
                      <span className="flex items-center gap-1 rounded-full bg-star-gold px-2 py-1 text-section-dark">
                        <Clock className="h-4 w-4" aria-hidden /> {waitingLabel(w)}
                      </span>
                    ) : (
                      <span className="flex items-center gap-1 text-section-dark-fg/70">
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
          now={clock}
          quote={openQuoteFor(open, openQuotes)}
          actions={actions}
          offline={offline}
          sendingEnabled={sendingEnabled}
          sendingLock={sendingLock}
          vehiclesKnown={vehiclesKnown}
          onClose={() => setOpen(null)}
          {...(onOpenQuote ? { onOpenQuote } : {})}
        />
      )}
    </div>
  );
}

/**
 * One conversation: the messages, and the reply with its exact-text review.
 * As a sheet on its own, or `inline` under the customer's row on Waiting.
 */
export function Thread({
  inline = false,
  c,
  now,
  quote,
  actions,
  offline,
  sendingEnabled,
  sendingLock,
  vehiclesKnown,
  onClose,
  onOpenQuote,
}: {
  inline?: boolean;
  vehiclesKnown: boolean;
  sendingLock: SendingLock;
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
  const [failed, setFailed] = useState<false | "error" | "denied" | "unlinked">(false);
  const [text, setText] = useState("");
  const [review, setReview] = useState(false);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<false | "error" | "denied" | "held">(false);
  const [recordWarning, setRecordWarning] = useState(false);
  const replyId = useId();
  useEffect(() => {
    let live = true;
    actions.loadThread(c).then(
      (r) => {
        if (!live) return;
        if (r.access !== "ok") setFailed(r.access);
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
    if (!reply || sending || offline || !sendingEnabled || c.sendHeld) return;
    setSending(true);
    setSendError(false);
    try {
      const r = await actions.sendReply(c, reply);
      if (!r.sent) {
        setSendError(
          r.reason === "no_access" ? "denied" : r.reason === "held_back" ? "held" : "error",
        );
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
      setRecordWarning(r.recorded === false);
      setText("");
      setReview(false);
    } catch {
      setSendError("error");
    } finally {
      setSending(false);
    }
  }
  const body = (
    <>
      {review && reply ? (
        <div>
          <p className="text-base text-section-dark-fg/70">To</p>
          <p className="text-xl font-bold">{c.name}</p>
          <p className="text-base text-section-dark-fg/70">{c.phone ?? "No phone number"}</p>
          {(c.vehicle || vehiclesKnown) && (
            <p className="text-base text-section-dark-fg/70">{c.vehicle ?? NO_VEHICLE_ON_FILE}</p>
          )}
          <p className="mt-5 text-base text-section-dark-fg/70">Exact text that will be sent</p>
          <p className="mt-2 rounded-xl border-2 border-border-dark p-4 text-lg whitespace-pre-wrap break-words">
            {reply}
          </p>
          <p className="mt-3 text-sm text-section-dark-fg/70">
            This is the final check. There is no undo.
          </p>
          <BigButton
            type="button"
            className="mt-4"
            disabled={sending || offline || !sendingEnabled || !!c.sendHeld}
            onClick={onSend}
          >
            {!sendingEnabled ? (
              <span className="flex items-center justify-center gap-2">
                <Lock className="h-5 w-5 shrink-0" aria-hidden />{" "}
                {sendLockWords(sendingLock).button}
              </span>
            ) : c.sendHeld ? (
              <span className="flex items-center justify-center gap-2">
                <Lock className="h-5 w-5 shrink-0" aria-hidden /> {SEND_HELD_BUTTON}
              </span>
            ) : offline ? (
              "Offline — can't send"
            ) : sending ? (
              "Sending…"
            ) : (
              `Send text to ${c.name}`
            )}
          </BigButton>
          <BigButton
            type="button"
            variant="ghost"
            className="mt-3"
            onClick={() => setReview(false)}
          >
            Back to edit
          </BigButton>
        </div>
      ) : (
        <>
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
          {(c.vehicle || vehiclesKnown) && (
            <p className="mt-3 text-base text-section-dark-fg/70">
              {c.vehicle ?? NO_VEHICLE_ON_FILE}
            </p>
          )}
          {standingLine(c) && (
            <p className="mt-2 text-base font-semibold break-words">{standingLine(c)}</p>
          )}
          {quote && (
            <p className="mt-1 text-base text-section-dark-fg/80">Quote open · {quote.label}</p>
          )}
          <div className="mt-4 space-y-2" aria-live="polite">
            {failed === "unlinked" ? (
              <p className="text-base font-semibold text-section-dark-fg/70">
                {CRM_NOT_CONNECTED_MESSAGES}
              </p>
            ) : failed === "denied" ? (
              <p className="text-base font-semibold text-section-dark-fg/70">{NO_ACCESS_READ}</p>
            ) : failed ? (
              <p className="text-base">
                Couldn't load this conversation. Close it and open it again.
              </p>
            ) : msgs === null ? (
              <p className="text-base">Loading…</p>
            ) : msgs.length === 0 ? (
              <p className="text-base">No text messages in this conversation.</p>
            ) : (
              msgs.map((m) => (
                <div
                  key={m.id}
                  className={`max-w-[85%] rounded-2xl px-4 py-2 text-base break-words ${m.direction === "outbound" ? "ml-auto border border-border-dark bg-owner-field" : "border border-border-dark"}`}
                >
                  <p className="whitespace-pre-wrap">{m.body}</p>
                  <p className="mt-1 text-xs opacity-70">
                    {m.direction !== "outbound"
                      ? ""
                      : m.automatic
                        ? "Automatic notice · "
                        : "You · "}
                    {now - Date.parse(m.at) < 86_400_000
                      ? timeOfDay(Date.parse(m.at))
                      : formatAgo(m.at, now)}
                  </p>
                </div>
              ))
            )}
          </div>
          {recordWarning && (
            <p role="alert" className="mt-3 text-base text-star-gold">
              The text was sent, but couldn't be added to Sent to customers.
            </p>
          )}
          <label htmlFor={replyId} className="mt-5 block text-base font-semibold">
            Reply by text
          </label>
          <textarea
            id={replyId}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setReview(false);
            }}
            maxLength={MAX_REPLY_CHARS}
            rows={3}
            className="mt-2 w-full rounded-xl border-2 border-border-dark bg-transparent p-3 text-lg"
          />
          {sendError && (
            <p role="alert" className="mt-2 text-base font-semibold text-red-soft">
              {sendError === "denied"
                ? NO_ACCESS_SEND
                : sendError === "held"
                  ? sendHeldAfter(c.name)
                  : "Didn't send. Nothing went to the customer — try again."}
            </p>
          )}
          <BigButton
            type="button"
            className="mt-3"
            disabled={!reply || sending}
            onClick={() => setReview(true)}
          >
            Review exact text
          </BigButton>
          <p className="mt-2 text-sm text-section-dark-fg/60">
            {!sendingEnabled
              ? sendLockWords(sendingLock).note
              : c.sendHeld
                ? sendHeldNote(c.name)
                : "Nothing sends until you review it and tap the final Send button."}
          </p>
        </>
      )}
    </>
  );
  if (inline)
    return (
      <div data-thread={c.id}>
        {review && reply && <h3 className="mb-3 text-xl font-bold">Review text to {c.name}</h3>}
        {body}
      </div>
    );
  return (
    <BottomSheet open title={review ? `Review text to ${c.name}` : c.name} onClose={onClose}>
      {body}
    </BottomSheet>
  );
}
