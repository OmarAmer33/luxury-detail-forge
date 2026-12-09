// Double bookings. The website lets a request through even when its slot is
// already taken, so two appointments can sit on the same time. Pure: finds
// which unconfirmed requests overlap another live appointment.
export type ClashEvent = {
  id: string;
  startTime: string;
  endTime: string;
  appointmentStatus?: string;
  deleted?: boolean;
};

/** Appointments that really put a car in the shop. Cancelled ones do not. */
const LIVE = new Set(["new", "confirmed", "showed"]);

export function isLiveAppointment(e: ClashEvent): boolean {
  return !e.deleted && LIVE.has(e.appointmentStatus ?? "");
}

/** For each unconfirmed request, the ids of the live appointments it overlaps. */
export function findClashes(events: ClashEvent[]): Map<string, string[]> {
  const live = events
    .filter(isLiveAppointment)
    .map((e) => ({ e, start: Date.parse(e.startTime), end: Date.parse(e.endTime) }))
    .filter((x) => Number.isFinite(x.start) && Number.isFinite(x.end));
  const out = new Map<string, string[]>();
  for (const a of live) {
    if (a.e.appointmentStatus !== "new") continue;
    const others = live
      .filter((b) => b.e.id !== a.e.id && a.start < b.end && b.start < a.end)
      .sort((x, y) => x.start - y.start)
      .map((b) => b.e.id);
    if (others.length) out.set(a.e.id, others);
  }
  return out;
}
