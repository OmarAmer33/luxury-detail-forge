import { useState } from "react";
import { JobView, type JobPhoto } from "./JobView";
import type { CollectionSettings, Job, JobStatus, MoneyEvent } from "@/lib/owner/jobs";
import type { OwnerRequest } from "@/lib/owner/types";

/** His own stated deposit rule. Everything else is unset, as it is in the real app today. */
export const DEMO_SETTINGS: CollectionSettings = {
  depositSmallCents: 5000,
  depositLargeCents: 15000,
  depositThresholdCents: 50000,
  fullAmountOverShare: 0.5,
  depositPromptStatus: "booked",
  balancePromptStatus: "done",
  reviewUrl: null,
  // Example only: card is shown as not chosen, as it is for real until he decides.
  accounts: { cash: "demo", card: null, transfer: "demo", other: "demo" },
  noticesExpectedSince: null,
};

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * The job screen with invented data. Nothing here calls the server: cash saves,
 * card is turned down and transfer comes back unsure, so every state can be seen.
 */
export function DemoJob({
  request,
  totalCents,
  onBack,
}: {
  request: OwnerRequest;
  totalCents: number;
  onBack: () => void;
}) {
  const [status, setStatus] = useState<JobStatus>("booked");
  const [events, setEvents] = useState<MoneyEvent[]>([]);
  const [photos, setPhotos] = useState<JobPhoto[]>([]);
  const job: Job = {
    id: `demo-${request.id}`,
    createdAt: request.startTime,
    origin: "confirmed_request",
    name: request.name,
    phone: request.phone,
    email: request.email ?? null,
    vehicle: request.vehicle,
    service: request.service,
    scheduledStart: request.startTime,
    appointmentId: request.id,
    estimateId: "demo-estimate",
    invoiceId: null,
    status,
    readyAt: null,
    doneAt: null,
    // The demo's second job came from a quote and then a booking, so it shows the join note.
    joined:
      request.id === "demo-job-2"
        ? { at: request.startTime, link: "appointment", car: "unknown" }
        : null,
  };
  const put = (e: MoneyEvent) => {
    setEvents((es) =>
      es.some((x) => x.id === e.id) ? es.map((x) => (x.id === e.id ? e : x)) : [...es, e],
    );
    return e;
  };
  return (
    <JobView
      job={job}
      events={events}
      totalCents={totalCents}
      totalNote={null}
      settings={DEMO_SETTINGS}
      texts={{ on: false, state: "off", reviewLink: false }}
      writesOn={false}
      photos={photos}
      offline={false}
      onBack={onBack}
      actions={{
        takePayment: async ({ eventId, amountCents, method }) => {
          const had = events.find((e) => e.id === eventId);
          if (had) return had;
          await wait(400);
          return put({
            id: eventId,
            jobId: job.id,
            amountCents,
            method,
            takenAt: new Date().toISOString(),
            source: "app",
            writeState:
              method === "cash" ? "saved" : method === "transfer" ? "unsure" : "not_saved",
            failure:
              method === "cash"
                ? null
                : method === "transfer"
                  ? "No answer from Wave"
                  : "Wave turned it down (demo)",
            waveId: method === "cash" ? `demo-${eventId}` : null,
            reverses: null,
          });
        },
        retry: async (eventId) => {
          await wait(400);
          const e = events.find((x) => x.id === eventId);
          if (!e) throw new Error("missing");
          return put({ ...e, writeState: "saved", failure: null, waveId: `demo-${eventId}` });
        },
        undo: async (eventId) => {
          const e = events.find((x) => x.id === eventId);
          if (!e) return { ok: false, reason: "Not found." };
          put({
            ...e,
            id: crypto.randomUUID(),
            amountCents: -e.amountCents,
            takenAt: new Date().toISOString(),
            writeState: "saved",
            failure: null,
            waveId: null,
            reverses: e.id,
          });
          return {
            ok: true,
            wave: e.writeState === "saved" ? { state: "removed" } : { state: "none" },
          };
        },
        setStatus: async (next) => {
          await wait(200);
          setStatus(next);
          return { ok: true, text: { sent: false, reason: "disabled" } };
        },
        addPhoto: async (kind, file) => {
          setPhotos((ps) => [
            ...ps,
            { id: crypto.randomUUID(), kind, url: URL.createObjectURL(file) },
          ]);
        },
      }}
    />
  );
}
