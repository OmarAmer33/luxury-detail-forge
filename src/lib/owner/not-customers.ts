// The one list of records that are not customers: the shop's own contact and
// test records. Every reader that lists or counts people asks notCustomer();
// nothing else decides this. Nothing is deleted anywhere: these records stay
// in the CRM and are simply never shown or counted as customers here.
//
// To change who is left out, change this list and nothing else.
export const NOT_CUSTOMERS = {
  /** CRM contact ids. */
  contactIds: [
    "s1g2Vw1LBn4bact2lySu", // the shop's own contact (its reminders go here)
    "eX95Cjdm2CEKPFsUcQsq", // "Tester" test record
    "ZGgVKePibzJpv2id3ZCo", // "Zz Test" test record
    "o6cdPJJduoliQvwWkLLW", // "ZZ API Shape Test" contact
  ],
  /** Phone numbers, last ten digits. */
  phones: [
    "9082933934", // the shop phone
    "9083410202", // the shop's messaging number
    "2014529152", // the support test mobile
  ],
  /** Names that are plainly test records. */
  names: [/^zz\b/i, /^tester\b/i, /\btest\b/i],
  /**
   * Names that can only be a test record. For records known by a name alone
   * (a quote or invoice in Wave, a saved website row), where hiding a real
   * customer hides money or a fault from him: a name that is merely unusual,
   * like a surname of Test, is shown.
   */
  sureNames: [
    /^zz\b/i,
    /\bdelete me\b/i,
    /^test(er)?(\s+(test|tester|customer|record|quote|booking|user))*$/i,
  ],
  /** Appointment titles that are plainly tests. */
  titles: [/\btest\b/i, /\bignore\b/i, /do not book/i],
} as const;

const lastTen = (p: string | null | undefined): string => {
  const d = (p ?? "").replace(/\D/g, "");
  return d.length >= 10 ? d.slice(-10) : "";
};

export type MaybeCustomer = {
  contactId?: string | null | undefined;
  name?: string | null | undefined;
  phone?: string | null | undefined;
  title?: string | null | undefined;
};

/** True for the shop's own contact and for test records. */
export function notCustomer(r: MaybeCustomer): boolean {
  const list = NOT_CUSTOMERS;
  if (r.contactId && (list.contactIds as readonly string[]).includes(r.contactId)) return true;
  const phone = lastTen(r.phone);
  if (phone && (list.phones as readonly string[]).includes(phone)) return true;
  const name = r.name?.trim() ?? "";
  if (name && list.names.some((p) => p.test(name))) return true;
  const title = r.title?.trim() ?? "";
  return title !== "" && list.titles.some((p) => p.test(title));
}

/** Only real customers. */
export function customersOnly<T extends MaybeCustomer>(rows: T[]): T[] {
  return rows.filter((r) => !notCustomer(r));
}

/**
 * True only when the record is unmistakably one of ours: the name can be
 * nothing but a test, or the number is on the list. When in doubt it is a
 * customer and is shown.
 */
export function plainlyNotCustomer(r: {
  name?: string | null | undefined;
  phone?: string | null | undefined;
}): boolean {
  const phone = lastTen(r.phone);
  if (phone && (NOT_CUSTOMERS.phones as readonly string[]).includes(phone)) return true;
  const name = r.name?.trim() ?? "";
  return name !== "" && NOT_CUSTOMERS.sureNames.some((p) => p.test(name));
}
