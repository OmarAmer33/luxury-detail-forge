import { ownerHeadMeta } from "@/lib/owner/head";
import { Link, createFileRoute, notFound } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { useState } from "react";
import { isDemoHost } from "@/lib/owner/demo-host";
import { endTimeFor } from "@/lib/owner/durations";
import { nyInstant } from "@/lib/owner/time";
import type { OwnerRequest } from "@/lib/owner/types";
import { AppChrome, type DemoScreen } from "@/components/owner/AppChrome";
import { MoneyView } from "@/components/owner/MoneyView";
import { WelcomeView } from "@/components/owner/WelcomeView";
import { moneySummary, type Bucket } from "@/lib/owner/money";
import { RequestsView, type RequestActions } from "@/components/owner/RequestsView";
import { TodayView } from "@/components/owner/TodayView";
import { QuotesView } from "@/components/owner/QuotesView";
import { InboxView } from "@/components/owner/InboxView";
import { CalendarView } from "@/components/owner/CalendarView";
import { validCalendarDate, type CalendarMode } from "@/lib/owner/calendar";
import { nyWall } from "@/lib/owner/time";
import { requestToInquiry } from "@/lib/owner/quotes";
import { useOnline } from "@/lib/owner/use-online";

// The price map is not private; read it only after the host check passed.
async function loadQuoteMap() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data } = await supabaseAdmin
    .from("quote_service_map")
    .select("service,size,pricing_mode,wave_product_id,label");
  return data ?? [];
}

// Preview-only demo. The host is checked on the server, and the invented data
// is delivered by this check, so a production host never receives it.
const loadDemo = createServerFn({ method: "GET" }).handler(async () => {
  // The URL host, not a forwarding header a caller could set.
  const host = new URL(getRequest().url).hostname;
  if (!isDemoHost(host)) throw notFound();
  const {
    makeDemoRequests,
    makeDemoJobs,
    makeDemoInquiries,
    makeDemoQuotes,
    makeDemoDrafts,
    makeDemoConversations,
    makeDemoThreads,
    makeDemoPayments,
    makeDemoCalendar,
  } = await import("@/lib/owner/demo-fixtures");
  const checkedAt = Date.now();
  return {
    requests: makeDemoRequests(checkedAt),
    jobs: makeDemoJobs(checkedAt),
    inquiries: makeDemoInquiries(checkedAt),
    quotes: makeDemoQuotes(checkedAt),
    map: await loadQuoteMap(),
    drafts: makeDemoDrafts(checkedAt),
    conversations: makeDemoConversations(checkedAt),
    threads: makeDemoThreads(checkedAt),
    payments: makeDemoPayments(checkedAt),
    calendar: makeDemoCalendar(checkedAt),
    checkedAt,
  };
});

type DemoSearch = {
  screen?: DemoScreen;
  bucket?: Bucket;
  day?: "empty";
  inquiry?: string;
  view?: "calendar";
  date?: string;
  mode?: CalendarMode;
};

export const Route = createFileRoute("/app_/demo")({
  validateSearch: (s: Record<string, unknown>): DemoSearch => ({
    ...(s["screen"] === "requests" ||
    s["screen"] === "today" ||
    s["screen"] === "quotes" ||
    s["screen"] === "inbox" ||
    s["screen"] === "money" ||
    s["screen"] === "welcome"
      ? { screen: s["screen"] }
      : {}),
    ...(s["bucket"] === "open" || s["bucket"] === "accepted" || s["bucket"] === "lapsed"
      ? { bucket: s["bucket"] }
      : {}),
    ...(s["day"] === "empty" ? { day: "empty" as const } : {}),
    ...(typeof s["inquiry"] === "string" ? { inquiry: s["inquiry"] } : {}),
    ...(s["view"] === "calendar" ? { view: "calendar" as const } : {}),
    ...(validCalendarDate(s["date"]) ? { date: s["date"] } : {}),
    ...(s["mode"] === "week" || s["mode"] === "day" ? { mode: s["mode"] } : {}),
  }),
  loader: () => loadDemo(),
  head: () => ({
    meta: [{ title: "Demo — Top Elite Auto Shop" }, ...ownerHeadMeta],
  }),
  component: DemoPage,
  notFoundComponent: () => (
    <div className="px-6 py-24 text-center">
      <h1 className="text-3xl font-bold">Page not found</h1>
    </div>
  ),
  errorComponent: () => (
    <div className="px-6 py-24 text-center">
      <h1 className="text-3xl font-bold">Page not found</h1>
    </div>
  ),
});

function DemoPage() {
  const {
    requests: initial,
    jobs,
    inquiries,
    quotes,
    map,
    drafts,
    conversations,
    threads,
    payments,
    checkedAt,
    calendar,
  } = Route.useLoaderData();
  const { screen = "today", day, inquiry, bucket, view, date, mode } = Route.useSearch();
  const navigate = Route.useNavigate();
  const online = useOnline();
  const [requests, setRequests] = useState<OwnerRequest[]>(initial);
  const [calendarJobs, setCalendarJobs] = useState<OwnerRequest[]>(calendar.jobs);
  const [calendarRequests, setCalendarRequests] = useState<OwnerRequest[]>(calendar.requests);
  const calendarActions: RequestActions = {
    confirm: async (r, choice) => {
      setCalendarJobs((jobs) => [
        ...jobs,
        { ...r, endTime: new Date(endTimeFor(Date.parse(r.startTime), choice)).toISOString() },
      ]);
      setCalendarRequests((rs) => rs.filter((x) => x.id !== r.id));
    },
    reschedule: async (r, to) => {
      const start = nyInstant(to.date, to.minutes);
      const update = (rs: OwnerRequest[]) =>
        rs.map((x) =>
          x.id === r.id
            ? {
                ...x,
                startTime: new Date(start).toISOString(),
                endTime: new Date(start + to.lengthMinutes * 60000).toISOString(),
              }
            : x,
        );
      setCalendarJobs(update);
      setCalendarRequests(update);
    },
    decline: async (r) => {
      setCalendarRequests((rs) => rs.filter((x) => x.id !== r.id));
    },
  };
  const remove = (id: string) => setRequests((rs) => rs.filter((x) => x.id !== id));
  // Local state only: no server function is called by any demo action.
  const actions: RequestActions = {
    confirm: async (r, choice) => {
      endTimeFor(Date.parse(r.startTime), choice);
      remove(r.id);
    },
    reschedule: async (r, to) => {
      const s = nyInstant(to.date, to.minutes);
      setRequests((rs) =>
        rs.map((x) =>
          x.id === r.id
            ? {
                ...x,
                startTime: new Date(s).toISOString(),
                endTime: new Date(s + to.lengthMinutes * 60000).toISOString(),
              }
            : x,
        ),
      );
    },
    decline: async (r) => remove(r.id),
  };
  const empty = day === "empty";
  return (
    <AppChrome
      demo={{
        screen,
        onScreen: (next) =>
          navigate({ search: ({ bucket: _drop, ...p }) => ({ ...p, screen: next }) }),
      }}
      lastFetched={checkedAt}
    >
      {screen === "welcome" ? (
        <WelcomeView onDone={() => navigate({ search: (p) => ({ ...p, screen: "today" }) })} />
      ) : screen === "money" ? (
        <MoneyView
          summary={moneySummary(
            empty
              ? { wave: { quotes: [], payments: [] }, bookedCount: 0 }
              : { wave: { quotes, payments }, bookedCount: jobs.length },
            checkedAt,
          )}
          onBucket={(b) => navigate({ search: (p) => ({ ...p, screen: "quotes", bucket: b }) })}
        />
      ) : screen === "inbox" ? (
        <InboxView
          conversations={empty ? [] : conversations}
          now={checkedAt}
          openQuotes={quotes
            .filter(
              (q) => !q.events.some((e) => ["accepted", "declined", "expired"].includes(e.type)),
            )
            .map((q) => ({ label: `${q.number} · ${q.service}`, email: q.email, phone: null }))}
          offline={!online}
          // The demo is preview-only, where reply sending is always off.
          sendingEnabled={false}
          onOpenQuote={() => navigate({ search: (p) => ({ ...p, screen: "quotes" }) })}
          actions={{
            // Local only: demo replies never leave the page.
            loadThread: async (c) => ({ access: "ok", messages: threads[c.id] ?? [] }),
            sendReply: async () => ({ sent: false, reason: "disabled" }),
          }}
        />
      ) : screen === "quotes" ? (
        <QuotesView
          inquiries={empty ? [] : [...inquiries, ...requests.map(requestToInquiry)]}
          quotes={empty ? [] : quotes}
          map={map}
          now={checkedAt}
          drafts={empty ? [] : drafts}
          saveDraft={async () => undefined}
          {...(inquiry ? { openId: inquiry } : {})}
          {...(bucket ? { bucket } : {})}
        />
      ) : screen === "today" ? (
        <>
          <div className="mx-auto mb-5 flex max-w-4xl gap-2" aria-label="Today views">
            <button
              className="min-h-12 rounded-xl border border-border-dark px-5 font-bold"
              aria-pressed={view !== "calendar"}
              onClick={() => navigate({ search: (p) => ({ ...p, view: undefined }) })}
            >
              Today
            </button>
            <button
              className="min-h-12 rounded-xl border border-border-dark px-5 font-bold"
              aria-pressed={view === "calendar"}
              onClick={() => navigate({ search: (p) => ({ ...p, view: "calendar" }) })}
            >
              Calendar
            </button>
          </div>
          {view === "calendar" ? (
            <CalendarView
              jobs={empty ? [] : calendarJobs}
              requests={empty ? [] : calendarRequests}
              date={date ?? calendar.monday}
              mode={mode}
              now={checkedAt}
              fetchedAt={checkedAt}
              status="success"
              offline={!online}
              actions={calendarActions}
              onRefresh={() => undefined}
              onChange={(nextDate, nextMode) =>
                navigate({ search: (p) => ({ ...p, date: nextDate, mode: nextMode }) })
              }
            />
          ) : (
            <TodayView
              needs={empty ? [] : requests}
              today={empty ? [] : jobs}
              fetchedAt={checkedAt}
              status="success"
              offline={!online}
              actions={actions}
              onRefresh={() => undefined}
              onQuote={(r) =>
                navigate({ search: (p) => ({ ...p, screen: "quotes", inquiry: r.id }) })
              }
              help={
                <Link
                  to="/app/demo"
                  search={(p) => ({ ...p, screen: "welcome" })}
                  className="min-h-10 pt-2 text-sm text-section-dark-fg/60 underline underline-offset-4"
                >
                  Help
                </Link>
              }
            />
          )}
        </>
      ) : (
        <RequestsView
          requests={empty ? [] : requests}
          status="success"
          checkedAt={checkedAt}
          actions={actions}
          offline={!online}
        />
      )}
    </AppChrome>
  );
}
