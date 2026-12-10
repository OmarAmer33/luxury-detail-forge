import { phoneKey, type Conversation } from "./inbox";
import type { Inquiry, SentQuote } from "./quotes";
import type { OwnerRequest } from "./types";

export type CustomerRef = { key: string; name: string };
type Contact = { name: string; phone?: string | null; email?: string | null };

/** Phone (last ten digits), then email; a name is only the no-contact fallback. */
export function customerKey(contact: Contact): string {
  const phone = phoneKey(contact.phone ?? null);
  if (phone) return `phone:${phone}`;
  const email = contact.email?.trim().toLowerCase();
  if (email) return `email:${email}`;
  return `name:${
    contact.name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "unknown"
  }`;
}

export function customerRef(contact: Contact): CustomerRef {
  return { key: customerKey(contact), name: contact.name };
}

export type CustomerDetails = {
  key: string;
  name: string;
  phone: string | null;
  email: string | null;
  vehicles: string[];
  jobs: OwnerRequest[];
  requests: OwnerRequest[];
  inquiries: Inquiry[];
  quotes: SentQuote[];
  conversations: Conversation[];
};

function unique<T extends { id: string }>(items: T[]): T[] {
  return [...new Map(items.map((item) => [item.id, item])).values()];
}

export function buildCustomer(
  key: string,
  source: {
    jobs?: OwnerRequest[];
    requests?: OwnerRequest[];
    inquiries?: Inquiry[];
    quotes?: SentQuote[];
    conversations?: Conversation[];
  },
  preferredName?: string,
): CustomerDetails | null {
  const jobs = unique((source.jobs ?? []).filter((r) => customerKey(r) === key)).sort((a, b) =>
    b.startTime.localeCompare(a.startTime),
  );
  const requests = unique((source.requests ?? []).filter((r) => customerKey(r) === key)).sort(
    (a, b) => b.startTime.localeCompare(a.startTime),
  );
  const inquiries = unique((source.inquiries ?? []).filter((q) => customerKey(q) === key)).sort(
    (a, b) => b.receivedAt.localeCompare(a.receivedAt),
  );
  const quotes = unique(
    (source.quotes ?? []).filter((q) => customerKey({ ...q, name: q.customer }) === key),
  );
  const conversations = unique((source.conversations ?? []).filter((c) => customerKey(c) === key));
  if (
    !jobs.length &&
    !requests.length &&
    !inquiries.length &&
    !quotes.length &&
    !conversations.length
  )
    return null;
  const contacts: Contact[] = [
    ...conversations,
    ...jobs,
    ...requests,
    ...inquiries,
    ...quotes.map((q) => ({ ...q, name: q.customer })),
  ];
  const vehicles = [
    ...new Set(
      [...jobs, ...requests, ...inquiries, ...quotes, ...conversations]
        .map((item) => item.vehicle)
        .filter((vehicle): vehicle is string => !!vehicle?.trim()),
    ),
  ];
  return {
    key,
    name: preferredName || contacts[0]?.name || "Customer",
    phone: contacts.find((contact) => contact.phone)?.phone ?? null,
    email: contacts.find((contact) => contact.email)?.email ?? null,
    vehicles,
    jobs,
    requests,
    inquiries,
    quotes,
    conversations,
  };
}

/** Said where a record has no car of its own and none could be matched. */
export const NO_VEHICLE_ON_FILE = "No vehicle on file";

type WithVehicle = { phone?: string | null; email?: string | null; vehicle?: string | null };

/**
 * A message or a Wave quote carries no car. When the same person (phone's last
 * ten digits, or email; never the name alone) has a request or job that does,
 * that car is shown, marked "On file" because it was not given for this item.
 */
export function vehicleOnFile(person: WithVehicle, records: WithVehicle[]): string | null {
  const phone = phoneKey(person.phone ?? null);
  const email = person.email?.trim().toLowerCase() ?? "";
  if (!phone && !email) return null;
  const found = [
    ...new Set(
      records
        .filter(
          (r) =>
            (phone !== "" && phoneKey(r.phone ?? null) === phone) ||
            (email !== "" && r.email?.trim().toLowerCase() === email),
        )
        .map((r) => r.vehicle?.trim())
        .filter((v): v is string => !!v),
    ),
  ];
  return found.length ? `On file: ${found.join(" · ")}` : null;
}

/** Fills in the car for items that have none of their own; the rest are untouched. */
export function withVehiclesOnFile<T extends WithVehicle>(items: T[], records: WithVehicle[]): T[] {
  return items.map((item) => {
    if (item.vehicle?.trim()) return item;
    const vehicle = vehicleOnFile(item, records);
    return vehicle ? { ...item, vehicle } : item;
  });
}
