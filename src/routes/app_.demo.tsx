import { DemoJob } from "@/components/owner/DemoJob";
import { ownerHeadMeta } from "@/lib/owner/head";
import { Link, createFileRoute, notFound, useRouterState } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { useState } from "react";
import { isDemoHost } from "@/lib/owner/demo-host";
import { endTimeFor } from "@/lib/owner/durations";
import { nyInstant } from "@/lib/owner/time";
import type { OwnerRequest } from "@/lib/owner/types";
import { AppChrome } from "@/components/owner/AppChrome";
import { MoneyView } from "@/components/owner/MoneyView";
import { NOTHING_ON, WelcomeView } from "@/components/owner/WelcomeView";
import {
  bookedInWindow,
  isBucket,
  moneySummary,
  moneyWindow,
  type Bucket,
} from "@/lib/owner/money";
import { listSearchParams, readListSearch, toListSearch } from "@/lib/owner/search";
import type { RequestActions } from "@/components/owner/RequestsView";
import { WaitingView } from "@/components/owner/WaitingView";
import { QuotesOutView } from "@/components/owner/QuotesOutView";
import { waitingLine, waitingLists } from "@/lib/owner/waiting";
import { TodayView } from "@/components/owner/TodayView";
import { StaticAttentionProvider } from "@/lib/owner/use-attention";
import { itemKey } from "@/lib/owner/attention";
import { CalendarView } from "@/components/owner/CalendarView";
import { SentView } from "@/components/owner/SentView";
import { TodayViewSwitch } from "@/components/owner/TodayViewSwitch";
import { AccountView } from "@/components/owner/AccountView";
import { ShopSettings } from "@/components/owner/ShopSettings";
import { CustomerView } from "@/components/owner/CustomerView";
import { InstallGuide } from "@/components/owner/InstallGuide";
import { validCalendarDate, type CalendarMode } from "@/lib/owner/calendar";
import { nyWall } from "@/lib/owner/time";
import { requestToInquiry } from "@/lib/owner/quotes";
import { CATALOG_SNAPSHOT } from "@/lib/owner/quotes-catalog";
import { useOnline } from "@/lib/owner/use-online";
import {
  normalizeDemoScreen,
  ownerTabForPath,
  readOwnerTabSearch,
  type DemoScreen,
} from "@/lib/owner/navigation";
import { buildCustomer, type CustomerRef } from "@/lib/owner/customer";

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
    makeDemoSentActivity,
    makeDemoBookingHolds,
    makeDemoBookingProblems,
    DEMO_HOLDS,
    DEMO_CLOSED,
    DEMO_STATED_PRICES,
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
    sentActivity: makeDemoSentActivity(checkedAt),
    bookingProblems: makeDemoBookingProblems(checkedAt),
    bookingHolds: makeDemoBookingHolds(checkedAt),
    holds: DEMO_HOLDS,
    closedDays: DEMO_CLOSED,
    statedPrices: DEMO_STATED_PRICES,
    checkedAt,
  };
});

type DemoSearch = {
  screen?: DemoScreen;
  bucket?: Bucket;
  /** "trouble" shows example bookings that didn't come through. */
  day?: "empty" | "trouble";
  inquiry?: string;
  conversation?: string;
  customer?: string;
  /** Which of today's demo jobs the job screen shows. */
  job?: string;
  name?: string;
  view?: "calendar";
  date?: string;
  mode?: CalendarMode;
  q?: string;
  show?: string;
  /** The demo screen that search belongs to: it never follows him to another one. */
  at?: string;
};

export const Route = createFileRoute("/app_/demo")({
  validateSearch: (s: Record<string, unknown>): DemoSearch => ({
    screen: normalizeDemoScreen(s["screen"]),
    ...(isBucket(s["bucket"]) ? { bucket: s["bucket"] } : {}),
    ...(s["day"] === "empty" || s["day"] === "trouble" ? { day: s["day"] } : {}),
    ...(typeof s["inquiry"] === "string" ? { inquiry: s["inquiry"] } : {}),
    ...(typeof s["conversation"] === "string" ? { conversation: s["conversation"] } : {}),
    ...(typeof s["customer"] === "string" ? { customer: s["customer"] } : {}),
    ...(typeof s["job"] === "string" ? { job: s["job"] } : {}),
    ...(typeof s["name"] === "string" ? { name: s["name"] } : {}),
    ...(s["view"] === "calendar" ? { view: "calendar" as const } : {}),
    ...(validCalendarDate(s["date"]) ? { date: s["date"] } : {}),
    ...(s["mode"] === "week" || s["mode"] === "day" ? { mode: s["mode"] } : {}),
    ...readListSearch(s),
    ...(typeof s["at"] === "string" ? { at: s["at"] } : {}),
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
    sentActivity,
    bookingProblems,
    bookingHolds,
    holds: demoHolds,
    closedDays: demoClosed,
    statedPrices,
  } = Route.useLoaderData();
  // The demo shop has been using the app for a month.
  const demoStart = checkedAt - 30 * 86_400_000;
  const startedAt = new Date(demoStart).toISOString();
  const {
    screen = "today",
    day,
    inquiry,
    conversation,
    bucket,
    q,
    show,
    at,
    view,
    date,
    mode,
    customer: customerId,
    job: jobId,
    name,
  } = useRouterState({ select: (state) => state.location.search }) as DemoSearch;
  const navigate = Route.useNavigate();
  const online = useOnline();
  const [requests, setRequests] = useState<OwnerRequest[]>(initial);
  const [todayJobs, setTodayJobs] = useState<OwnerRequest[]>(jobs);
  const [holds, setHolds] = useState(demoHolds);
  const [closedDays, setClosedDays] = useState(demoClosed);
  // The exact same stored request/job values feed both screens. No independent
  // render-time fixture generation and no appointment hidden from Calendar.
  const [calendarJobs, setCalendarJobs] = useState<OwnerRequest[]>([...calendar.jobs, ...jobs]);
  const [calendarRequests, setCalendarRequests] = useState<OwnerRequest[]>([
    ...calendar.requests,
    ...initial,
  ]);
  const remove = (id: string) => {
    setRequests((rs) => rs.filter((x) => x.id !== id));
    setCalendarRequests((rs) => rs.filter((x) => x.id !== id));
  };
  // Local state only: no server function is called by any demo action.
  const confirm = async (r: OwnerRequest, choice: Parameters<RequestActions["confirm"]>[1]) => {
    const confirmed = {
      ...r,
      endTime: new Date(endTimeFor(Date.parse(r.startTime), choice)).toISOString(),
    };
    setCalendarJobs((js) => [...js.filter((x) => x.id !== r.id), confirmed]);
    if (nyWall(Date.parse(r.startTime)).date === nyWall(checkedAt).date)
      setTodayJobs((js) => [...js.filter((x) => x.id !== r.id), confirmed]);
    remove(r.id);
  };
  const reschedule = async (r: OwnerRequest, to: Parameters<RequestActions["reschedule"]>[1]) => {
    const start = nyInstant(to.date, to.minutes);
    const end = endTimeFor(start, to.choice);
    const update = (rs: OwnerRequest[]) =>
      rs.map((x) =>
        x.id === r.id
          ? {
              ...x,
              startTime: new Date(start).toISOString(),
              endTime: new Date(end).toISOString(),
            }
          : x,
      );
    setRequests(update);
    setCalendarRequests(update);
    setCalendarJobs(update);
    setTodayJobs((js) =>
      update(js).filter(
        (x) => x.id !== r.id || nyWall(Date.parse(x.startTime)).date === nyWall(checkedAt).date,
      ),
    );
  };
  const calendarActions: RequestActions = {
    confirm,
    reschedule,
    decline: async (r) => remove(r.id),
  };
  const actions: RequestActions = { confirm, reschedule, decline: async (r) => remove(r.id) };
  const empty = day === "empty";
  const openCustomer = (customer: CustomerRef) =>
    navigate({
      resetScroll: false,
      search: (previous) => ({
        ...previous,
        screen: "customer",
        customer: customer.key,
        name: customer.name,
      }),
    });
  const onScreen = (next: DemoScreen) => {
    const tab = ownerTabForPath("", next);
    navigate({
      replace: !!tab,
      resetScroll: false,
      search: (previous) =>
        tab
          ? { ...(readOwnerTabSearch(tab) as DemoSearch), screen: next }
          : { ...previous, screen: next, customer: undefined, name: undefined },
    });
  };
  // The same address-kept search the real screens use.
  const listSearch = {
    search: toListSearch(at === screen ? { ...(q ? { q } : {}), ...(show ? { show } : {}) } : {}),
    onSearch: (next: { q: string; show: string | null }) =>
      navigate({
        replace: true,
        resetScroll: false,
        search: (previous) => ({
          ...previous,
          ...listSearchParams(next),
          at: next.q || next.show ? screen : undefined,
        }),
      }),
  };
  const customer = buildCustomer(
    customerId ?? "",
    {
      jobs: [...todayJobs, ...calendarJobs],
      requests: [...requests, ...calendarRequests],
      inquiries: [...inquiries, ...requests.map(requestToInquiry)],
      quotes,
      conversations,
    },
    name,
  );
  const conversationId = customer?.conversations[0]?.id;
  // The count on the Waiting tab, from the same invented records the screens show.
  const waitingNow = waitingLists(
    empty
      ? { requests: [], inquiries: [], conversations: [] }
      : { requests, inquiries, conversations },
  );
  const waitingTotal =
    waitingNow.confirm.length + waitingNow.price.length + waitingNow.reply.length;
  const back = () => {
    if (window.history.length > 1) window.history.back();
    else onScreen("today");
  };
  return (
    // Invented: two requests already tapped into, the rest never opened.
    <StaticAttentionProvider opened={[itemKey.request("demo-2"), itemKey.request("demo-5")]}>
      <AppChrome demo={{ screen, onScreen }} lastFetched={checkedAt} waiting={waitingTotal}>
        {screen === "welcome" ? (
          <WelcomeView sending={NOTHING_ON} onDone={() => onScreen("today")} />
        ) : screen === "install" ? (
          <InstallGuide installed={false} onDone={() => onScreen("account")} />
        ) : screen === "account" ? (
          <AccountView
            email={null}
            demo
            onHelp={() => onScreen("welcome")}
            onInstall={() => onScreen("install")}
            onSent={() => onScreen("sent")}
          >
            <ShopSettings
              holds={holds}
              closed={closedDays}
              status="ok"
              onSetHold={(name, onHold) =>
                setHolds((hs) => hs.map((h) => (h.name === name ? { ...h, onHold } : h)))
              }
              onAddClosed={(day) =>
                setClosedDays((cs) => [...cs.filter((c) => c.date !== day.date), day])
              }
              onRemoveClosed={(date) => setClosedDays((cs) => cs.filter((c) => c.date !== date))}
            />
          </AccountView>
        ) : screen === "customer" ? (
          customer ? (
            <CustomerView
              {...listSearch}
              customer={customer}
              now={checkedAt}
              thread={
                conversationId ? { access: "ok", messages: threads[conversationId] ?? [] } : null
              }
              sourceNote="All invented demo jobs, requests and quotes currently loaded."
              onBack={back}
            />
          ) : (
            <div>
              <h1 className="text-3xl font-bold">Customer not found</h1>
              <p className="mt-3 text-lg text-section-dark-fg/70">
                No demo record matches this customer.
              </p>
            </div>
          )
        ) : screen === "job" ? (
          (() => {
            const index = Math.max(
              0,
              todayJobs.findIndex((j) => j.id === jobId),
            );
            const request = todayJobs[index];
            return request ? (
              // Invented totals: one small job (full amount up front), then the two deposit sizes.
              <DemoJob
                key={request.id}
                request={request}
                totalCents={[5300, 31982, 124000][index % 3] ?? 31982}
                onBack={back}
              />
            ) : (
              <p className="mt-10 text-center text-lg">No demo job to show.</p>
            );
          })()
        ) : screen === "sent" ? (
          <SentView
            {...listSearch}
            items={empty ? [] : sentActivity}
            now={checkedAt}
            status="success"
            onOpenCustomer={openCustomer}
          />
        ) : screen === "money" ? (
          <MoneyView
            summary={moneySummary(
              empty
                ? { wave: { quotes: [], payments: [] }, bookedCount: 0, startedAt }
                : {
                    wave: { quotes, payments },
                    bookedCount: bookedInWindow(
                      [...todayJobs, ...calendarJobs],
                      moneyWindow(startedAt, checkedAt).fromMs ?? checkedAt,
                      checkedAt,
                    ),
                    startedAt,
                  },
              checkedAt,
            )}
            onBucket={(b) => {
              navigate({
                replace: true,
                resetScroll: false,
                search: (p) => ({ ...p, show: b, at: "money" }),
              });
              requestAnimationFrame(() =>
                document.getElementById("money-quotes")?.scrollIntoView({ block: "start" }),
              );
            }}
          >
            <QuotesOutView
              {...listSearch}
              quotes={empty ? [] : quotes}
              emptyNote="No quotes in Wave yet."
              now={checkedAt}
              startedAt={startedAt}
              onOpenCustomer={openCustomer}
            />
          </MoneyView>
        ) : screen === "waiting" ? (
          <WaitingView
            {...listSearch}
            requests={{ state: "ok", data: empty ? [] : requests }}
            inquiries={{ state: "ok", data: empty ? [] : inquiries }}
            messages={{
              state: "ok",
              // The demo is preview-only, where reply sending is always off.
              data: { conversations: empty ? [] : conversations, sendingEnabled: false },
            }}
            builder={{
              map,
              catalog: CATALOG_SNAPSHOT,
              holds,
              statedPrices,
              drafts: empty ? [] : drafts,
              saveDraft: async () => undefined,
            }}
            now={checkedAt}
            offline={!online}
            actions={actions}
            inbox={{
              // Local only: demo replies never leave the page.
              loadThread: async (c) => ({ access: "ok", messages: threads[c.id] ?? [] }),
              sendReply: async () => ({ sent: false, reason: "disabled" }),
            }}
            onOpenSent={() =>
              navigate({ resetScroll: false, search: (p) => ({ ...p, screen: "sent" }) })
            }
            onOpenCustomer={openCustomer}
            {...(conversation ? { openConversation: conversation } : {})}
            {...(inquiry ? { openInquiry: inquiry } : {})}
            onOpenUsed={() =>
              navigate({
                replace: true,
                resetScroll: false,
                search: (p) => ({ ...p, conversation: undefined, inquiry: undefined }),
              })
            }
          />
        ) : screen === "ask" ? (
          // Asking reads the shop's real records, and the demo has none: the tab
          // is here so the four tabs match the real app, and it says so plainly.
          <div className="mx-auto max-w-xl">
            <h1 className="text-3xl font-bold">Ask</h1>
            <p className="mt-3 text-lg">
              Ask answers from the shop's real appointments, messages and quotes, so it isn't part
              of this demo.
            </p>
            <p className="mt-3 text-base text-section-dark-fg/70">
              Nothing can be typed or sent from this screen. Today, Waiting and Money here use
              invented customers.
            </p>
          </div>
        ) : (
          <>
            <TodayViewSwitch
              calendar={view === "calendar"}
              onChange={(nextCalendar) =>
                navigate({
                  replace: true,
                  resetScroll: false,
                  search: (p) => ({ ...p, view: nextCalendar ? "calendar" : undefined }),
                })
              }
            />
            {view === "calendar" ? (
              <CalendarView
                jobs={empty ? [] : calendarJobs}
                requests={empty ? [] : calendarRequests}
                date={date ?? nyWall(checkedAt).date}
                mode={mode}
                now={checkedAt}
                fetchedAt={checkedAt}
                status="success"
                offline={!online}
                actions={calendarActions}
                onRefresh={() => undefined}
                onOpenCustomer={openCustomer}
                onChange={(nextDate, nextMode) =>
                  navigate({
                    resetScroll: false,
                    search: (p) => ({ ...p, date: nextDate, mode: nextMode }),
                  })
                }
              />
            ) : (
              <TodayView
                needs={empty ? [] : requests}
                today={empty ? [] : todayJobs}
                conversations={empty ? [] : conversations}
                inquiries={empty ? [] : inquiries}
                quotes={empty ? [] : quotes}
                startedAt={demoStart}
                bookingProblems={day === "trouble" ? bookingProblems : []}
                bookingHolds={day === "trouble" ? bookingHolds : []}
                {...(day === "trouble"
                  ? {
                      sendList: {
                        on: true,
                        phones: 1,
                        emails: 1,
                        unreadable: 0,
                        refusals: [
                          {
                            id: "demo-held-1",
                            kind: "customer_text:confirmed",
                            channel: "sms" as const,
                            destination: "(555) 010-4471",
                            reason: "not_listed",
                            firstAt: new Date(checkedAt - 20 * 60_000).toISOString(),
                            lastAt: new Date(checkedAt - 20 * 60_000).toISOString(),
                            times: 1,
                          },
                          {
                            id: "demo-held-2",
                            kind: "booking_shop_email",
                            channel: "email" as const,
                            destination: "shop@example.com",
                            reason: "not_listed",
                            firstAt: new Date(checkedAt - 3 * 3_600_000).toISOString(),
                            lastAt: new Date(checkedAt - 45 * 60_000).toISOString(),
                            times: 2,
                          },
                        ],
                      },
                    }
                  : {})}
                fetchedAt={checkedAt}
                status="success"
                offline={!online}
                actions={actions}
                onRefresh={() => undefined}
                onOpenCustomer={openCustomer}
                onOpenJob={(r) => {
                  navigate({
                    resetScroll: false,
                    search: (p) => ({ ...p, screen: "job", job: r.id }),
                  });
                }}
                onQuote={(r) =>
                  navigate({
                    resetScroll: false,
                    search: (p) => ({ ...p, screen: "waiting", inquiry: r.id }),
                  })
                }
                onOpenQuiet={() =>
                  navigate({
                    resetScroll: false,
                    search: (p) => ({ ...p, screen: "money", show: "quiet", at: "money" }),
                  })
                }
                onOpenAccepted={() =>
                  navigate({
                    resetScroll: false,
                    search: (p) => ({ ...p, screen: "money", show: "accepted", at: "money" }),
                  })
                }
                waitingTotal={waitingTotal}
                waitingLink={
                  <button
                    type="button"
                    onClick={() => onScreen("waiting")}
                    className="flex min-h-12 items-center text-left underline underline-offset-4"
                  >
                    {waitingLine(waitingTotal)} →
                  </button>
                }
                onOpenWork={(item) => {
                  if (item.kind === "message")
                    navigate({
                      resetScroll: false,
                      search: (p) => ({ ...p, screen: "waiting", conversation: item.id }),
                    });
                  else if (item.kind === "quote")
                    navigate({
                      resetScroll: false,
                      search: (p) => ({ ...p, screen: "waiting", inquiry: item.id }),
                    });
                  else
                    navigate({
                      resetScroll: false,
                      search: (p) => ({
                        ...p,
                        screen: "money",
                        show: item.kind === "chase" ? "quiet" : "accepted",
                        at: "money",
                      }),
                    });
                }}
                requestsLink={
                  <Link
                    to="/app/demo"
                    resetScroll={false}
                    search={(p) => ({ ...p, screen: "waiting" })}
                    className="inline-flex min-h-11 items-center underline underline-offset-4"
                  >
                    See older requests →
                  </Link>
                }
              />
            )}
          </>
        )}
      </AppChrome>
    </StaticAttentionProvider>
  );
}
