import { OWNER_TZ } from "@/lib/owner/time";
import type { OwnerRequest } from "@/lib/owner/types";

/** "Tue, Dec 22, 9:30 AM" in shop time. The model repeats this; it never formats a time itself. */
export function whenText(iso: string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: OWNER_TZ,
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(iso));
}

export function dayText(date: string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    weekday: "long",
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(new Date(`${date}T12:00:00Z`));
}

/** One appointment as the assistant is given it. A blank is null, never a made-up value. */
export function appointmentLine(r: OwnerRequest) {
  return {
    customer: r.name,
    service: r.service,
    car: r.vehicle,
    phone: r.phone,
    starts: whenText(r.startTime),
    ends: whenText(r.endTime),
  };
}
