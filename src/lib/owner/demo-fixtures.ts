// Invented demo requests for the preview-only /app/demo screen. Every name,
// phone number and vehicle here is made up. Times are relative to `now`.
import type { OwnerRequest } from "./types";
import { addDays, nyInstant, nyWall, weekday } from "./time";

const MIN = 60_000;

function nextOpenDay(from: string, offset: number): string {
  let d = addDays(from, offset);
  while (weekday(d) === 0) d = addDays(d, 1);
  return d;
}

function slot(date: string, minutes: number, length = 30) {
  const s = nyInstant(date, minutes);
  return {
    startTime: new Date(s).toISOString(),
    endTime: new Date(s + length * MIN).toISOString(),
  };
}

export function makeDemoRequests(now: number = Date.now()): OwnerRequest[] {
  const today = nyWall(now).date;
  let saturday = addDays(today, 1);
  while (weekday(saturday) !== 6) saturday = addDays(saturday, 1);
  const ago = (m: number) => new Date(now - m * MIN).toISOString();
  return [
    {
      id: "demo-1",
      name: "Maximiliana Wolfeschlegel-Hartenstein",
      service: "Full Detail",
      vehicle: "2021 Audi Q7 — grey",
      phone: "(555) 010-2231",
      ...slot(nextOpenDay(today, 1), 10 * 60),
      createdAt: ago(40),
    },
    {
      id: "demo-2",
      name: "Theo Brandt",
      service: "Ceramic Coating + Paint Correction + Interior Detail package",
      vehicle: "2019 BMW 540i — black",
      phone: "(555) 010-4410",
      ...slot(nextOpenDay(today, 2), 13 * 60),
      createdAt: ago(5 * 60),
    },
    {
      id: "demo-3",
      name: "Priya Castellanos",
      service: "Window Tint",
      vehicle: "2023 Honda Accord — white",
      phone: "(555) 010-7782",
      ...slot(nextOpenDay(today, 4), 9 * 60 + 30),
      createdAt: ago(9 * 24 * 60),
    },
    {
      id: "demo-4",
      name: "Marcus Oyelaran",
      service: "Exterior Detail",
      vehicle: "2018 Ford F-150 — blue",
      phone: "(555) 010-9034",
      ...slot(saturday, 11 * 60 + 30),
      createdAt: ago(26 * 60),
    },
    {
      id: "demo-5",
      name: "Lena Whitfield",
      service: "Not sure yet",
      vehicle: null,
      phone: "(555) 010-3357",
      ...slot(nextOpenDay(today, 5), 11 * 60),
      createdAt: ago(3 * 24 * 60),
    },
    {
      id: "demo-6",
      name: "Danny Reyes",
      service: "Interior Detail",
      vehicle: "2020 Toyota RAV4 — red",
      phone: "(555) 010-6128",
      ...slot(nextOpenDay(today, 6), 14 * 60 + 30),
      createdAt: ago(2 * 60),
    },
    {
      id: "demo-7",
      name: "Sofia Lindqvist",
      service: "Interior Detail",
      vehicle: "2022 Kia Telluride — green",
      phone: "(555) 010-5519",
      startTime: new Date(now - 2 * 60 * MIN).toISOString(),
      endTime: new Date(now - 90 * MIN).toISOString(),
      createdAt: ago(2 * 24 * 60),
    },
    {
      id: "demo-8",
      name: "Jamal Pritchard",
      service: "Full Detail",
      vehicle: "2017 Lexus RX 350 — silver",
      phone: "(555) 010-8846",
      startTime: new Date(now - 3 * 24 * 60 * MIN).toISOString(),
      endTime: new Date(now - 3 * 24 * 60 * MIN + 30 * MIN).toISOString(),
      createdAt: ago(5 * 24 * 60),
    },
    {
      id: "demo-9",
      name: "Hannah Okafor",
      service: "Exterior Detail",
      vehicle: "2024 Subaru Outback — tan",
      phone: "(555) 010-2702",
      startTime: new Date(now + 90 * MIN).toISOString(),
      endTime: new Date(now + 120 * MIN).toISOString(),
      createdAt: ago(18 * 60),
    },
  ];
}

/** Confirmed jobs for today: one finished, one in progress, one later. */
export function makeDemoJobs(now: number = Date.now()): OwnerRequest[] {
  const job = (
    id: string,
    name: string,
    service: string,
    vehicle: string | null,
    phone: string,
    startMin: number,
    endMin: number,
  ): OwnerRequest => ({
    id,
    name,
    service,
    vehicle,
    phone,
    startTime: new Date(now + startMin * MIN).toISOString(),
    endTime: new Date(now + endMin * MIN).toISOString(),
    createdAt: null,
  });
  return [
    job(
      "demo-job-1",
      "Grace Albright",
      "Exterior Detail",
      "2016 Mazda CX-5 — red",
      "(555) 010-1184",
      -240,
      -120,
    ),
    job(
      "demo-job-2",
      "Owen Delacroix",
      "Full Detail",
      "2022 Chevy Tahoe — black",
      "(555) 010-6650",
      -60,
      90,
    ),
    job("demo-job-3", "Ines Marchetti", "Window Tint", null, "(555) 010-4093", 180, 300),
  ];
}
