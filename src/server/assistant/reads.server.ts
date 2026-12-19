// Everything a tool is allowed to look at, as one small port. Tools take this
// and nothing else, so they cannot reach a write: every function here is a
// read that already exists in the app (tests/assistant-fence.test.ts).
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import type { OwnerRequest } from "@/lib/owner/types";
import type { CatalogProduct, MapRow } from "@/lib/owner/quotes";
import { toHolds, type ServiceHold } from "@/lib/owner/holds";
import { listCalendar } from "@/server/owner/calendar.server";
import { listRequests } from "@/server/owner/requests.server";
import { readWaveCatalogUnnoted } from "@/server/owner/wave.server";
import type { Crm } from "@/server/owner/crm.server";

export type AssistantReads = {
  /** The Monday-to-Sunday week holding this date: jobs in the calendar and requests not yet confirmed. */
  week(date: string, now: number): Promise<{ jobs: OwnerRequest[]; requests: OwnerRequest[] }>;
  /** Every appointment still waiting to be confirmed, as the Requests screen lists them. */
  unconfirmed(now: number): Promise<OwnerRequest[]>;
  /** Which service and size points at which line of his price list. */
  priceMap(): Promise<MapRow[]>;
  /** Services he has put on hold. */
  holds(): Promise<ServiceHold[]>;
  /** His price list as it is in Wave right now. Throws when it can't be read: never a stand-in. */
  priceList(): Promise<Record<string, CatalogProduct>>;
};

const refuse = (what: string) => async (): Promise<never> => {
  throw new Error(`The assistant cannot ${what}.`);
};

/**
 * The appointments client with its two changing calls taken out. The readers
 * above never use them; this makes sure nothing reached through the assistant
 * ever could.
 */
export function lookOnly(crm: Crm): Crm {
  return {
    ...crm,
    updateAppointment: refuse("change an appointment"),
    deleteEvent: refuse("delete an appointment"),
  };
}

/** The live reads. `crm` is a function so a missing connection fails the one lookup, not the turn. */
export function liveReads(db: SupabaseClient<Database>, crm: () => Crm): AssistantReads {
  return {
    week: (date, now) => listCalendar(lookOnly(crm()), date, now),
    unconfirmed: (now) => listRequests(lookOnly(crm()), now),
    async priceMap() {
      const { data, error } = await db
        .from("quote_service_map")
        .select("service,size,pricing_mode,wave_product_id,label");
      if (error) throw new Error("The price map could not be read.");
      return data ?? [];
    },
    async holds() {
      const { data, error } = await db
        .from("service_holds")
        .select("name, match_words, reason, on_hold, changed_at");
      if (error) throw new Error("The list of services on hold could not be read.");
      return toHolds(data ?? []);
    },
    priceList: () => readWaveCatalogUnnoted(),
  };
}
