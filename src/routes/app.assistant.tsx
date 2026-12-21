import { Link, createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import { AssistantView, type AssistantLine } from "@/components/owner/AssistantView";
import { QUOTE_LINK_CLASS, QuoteInline } from "@/components/owner/QuoteInline";
import { ownerQuotePreview } from "@/lib/owner/quote-preview.functions";
import {
  ownerAssistantSay,
  ownerAssistantThread,
  type AssistantThread,
} from "@/lib/owner/assistant.functions";
import { ownerHeadMeta } from "@/lib/owner/head";
import { ownerSendingState } from "@/lib/owner/welcome.functions";
import { useOnline } from "@/lib/owner/use-online";
import { useLiveClock } from "@/lib/owner/use-live-clock";

export const Route = createFileRoute("/app/assistant")({
  head: () => ({ meta: [{ title: "Ask — Top Elite Auto Shop" }, ...ownerHeadMeta] }),
  component: AssistantPage,
});

const THREAD_KEY = ["owner", "assistant", "thread"] as const;
// Only what he has typed and not yet sent. Answers are never kept on the phone.
const DRAFT_KEY = "owner-assistant-draft-v1";
const EMPTY: AssistantThread = { conversationId: null, due: [], messages: [] };

function readDraft(): string {
  try {
    return window.sessionStorage.getItem(DRAFT_KEY) ?? "";
  } catch {
    return "";
  }
}
function keepDraft(text: string): void {
  try {
    if (text) window.sessionStorage.setItem(DRAFT_KEY, text);
    else window.sessionStorage.removeItem(DRAFT_KEY);
  } catch {
    // Private mode: the box still holds it while the screen is open.
  }
}

function AssistantPage() {
  const online = useOnline();
  const now = useLiveClock();
  const queryClient = useQueryClient();
  const load = useServerFn(ownerAssistantThread);
  const say = useServerFn(ownerAssistantSay);
  const thread = useQuery({ queryKey: THREAD_KEY, queryFn: () => load(), retry: 1 });
  // What can really leave right now, so the opening never promises more.
  const readSending = useServerFn(ownerSendingState);
  const sending = useQuery({
    queryKey: ["owner", "sending-state"],
    queryFn: () => readSending(),
    retry: 1,
  });
  const [draft, setDraft] = useState("");
  const [waitingFor, setWaitingFor] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  // "Start a new conversation" shows an empty screen until the next message is answered.
  const [fresh, setFresh] = useState(false);

  useEffect(() => setDraft(readDraft()), []);
  const onDraft = (text: string) => {
    setDraft(text);
    keepDraft(text);
    if (failed) setFailed(false);
  };

  const shown = fresh ? EMPTY : (thread.data ?? EMPTY);
  const lines: AssistantLine[] = shown.messages.map((m) => ({
    id: m.id,
    role: m.role,
    body: m.body,
  }));

  const send = async (text: string) => {
    if (waitingFor !== null) return;
    setFailed(false);
    setWaitingFor(text);
    onDraft("");
    const before = shown;
    try {
      const said = await say({ data: { text, conversationId: before.conversationId } });
      if (!said.ok) throw new Error("not taken");
      const at = new Date().toISOString();
      const key = `${said.reply.conversationId}:${before.messages.length}`;
      queryClient.setQueryData<AssistantThread>(THREAD_KEY, {
        conversationId: said.reply.conversationId,
        due: thread.data?.due ?? [],
        messages: [
          ...before.messages,
          { id: `${key}:asked`, role: "owner", body: text, at },
          { id: `${key}:answer`, role: "assistant", body: said.reply.text, at },
        ],
      });
      setFresh(false);
      // Pick up kept reminders after an action; no background data polling.
      void queryClient.invalidateQueries({ queryKey: THREAD_KEY });
    } catch {
      // Nothing was asked. Put his words back so they are not lost.
      setFailed(true);
      setDraft(text);
      keepDraft(text);
    } finally {
      setWaitingFor(null);
    }
  };

  return (
    <AssistantView
      lines={lines}
      status={fresh ? "success" : thread.status}
      draft={draft}
      onDraft={onDraft}
      onSend={(text) => void send(text)}
      onNew={() => setFresh(true)}
      waitingFor={waitingFor}
      failed={failed}
      online={online}
      quoteCard={(questionId) => <LiveQuote questionId={questionId} />}
      remindersUnreadable={thread.data?.remindersUnreadable ?? false}
      sending={
        sending.status === "error"
          ? "unread"
          : sending.data
            ? {
                quotes: sending.data.quotes,
                replies: sending.data.replies,
                testList: sending.data.testList,
              }
            : null
      }
      due={(thread.data?.due ?? [])
        .filter((r) => Date.parse(r.dueAt) <= now)
        .map((r) => ({
          id: r.id,
          text: r.text,
          when: new Date(r.dueAt).toLocaleString("en-US", {
            timeZone: "America/New_York",
            weekday: "short",
            month: "short",
            day: "numeric",
            hour: "numeric",
            minute: "2-digit",
          }),
        }))}
    />
  );
}

/** The quote behind a question, read the same way the full preview reads it. Shows; sends nothing. */
function LiveQuote({ questionId }: { questionId: string }) {
  const load = useServerFn(ownerQuotePreview);
  const query = useQuery({
    queryKey: ["owner", "quote-preview", questionId],
    queryFn: () => load({ data: { questionId } }),
    // Never kept on the phone as if it were live: read again each time it is shown.
    staleTime: 0,
    gcTime: 0,
    retry: 1,
  });
  return (
    <QuoteInline
      preview={query.data ?? null}
      status={query.status}
      open={
        <Link
          to="/app/quote/$questionId"
          params={{ questionId }}
          data-quote-link
          className={QUOTE_LINK_CLASS}
        >
          Open the full quote
        </Link>
      }
    />
  );
}
