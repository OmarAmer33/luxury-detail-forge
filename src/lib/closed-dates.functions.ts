import { createServerFn } from "@tanstack/react-start";
import type { ClosedDate } from "./closed-dates";
import { loadClosedDates } from "@/server/booking/closed-dates.server";

/** The shop's closed days, for the public booking form. Public data, no sign-in. */
export const getClosedDates = createServerFn({ method: "GET" }).handler(
  async (): Promise<ClosedDate[]> => loadClosedDates(),
);
