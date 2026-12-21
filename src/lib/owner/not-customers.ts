// The one list of records that are not customers: the shop's own identities
// and our test records. Every reader that lists or counts people asks
// notCustomer(); nothing else decides this. Nothing is deleted anywhere: these
// records stay where they are and are simply never shown or counted as
// customers here.
//
// One rule, and it is strict. A record is set aside only when it carries one
// of the shop's own identities (a contact id, a phone number, an email
// address) or a name or title that can be nothing but a test. A name that
// merely contains the word "test" is a customer and is shown: Maria Test and
// Test Valley Motors are real people, and a booking he never saw costs more
// than junk he can see. When in doubt, show it.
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
  /** Phone numbers, last ten digits. The shop's own and the agency's own lines. */
  phones: [
    "9082933934", // the shop phone
    "9083410202", // the shop's messaging number
    "2014529152", // the support test mobile
    "9088758693", // the owner's own mobile (his own website bookings came from it)
  ],
  /** Email addresses, lower case. The shop's own and the agency's own. */
  emails: [
    "topeliteautomarketing@gmail.com",
    "topeliteauto01@gmail.com",
    "derrick@topeliteauto.com",
    "derrickgoode@gmail.com",
    "omar@priklpay.com",
  ],
  /** Names that can only be a test record: the whole name, not a word in it. */
  names: [
    /^zz\b/i,
    /\bdelete me\b/i,
    /^test(er)?(\s+(test|tester|customer|record|quote|booking|user))*$/i,
  ],
  /**
   * Appointment titles that can only be a test. A title holds the customer's
   * name, so the word "test" alone decides nothing here either.
   */
  titles: [/^zz\b/i, /\bdelete me\b/i, /\bdo not book\b/i, /\btest\b.*\bignore\b/i],
} as const;

const lastTen = (p: string | null | undefined): string => {
  const d = (p ?? "").replace(/\D/g, "");
  return d.length >= 10 ? d.slice(-10) : "";
};

/**
 * An address as its mailbox: lower case, without a "+tag", and for Gmail
 * without the dots Gmail ignores. Anything that is not an address is "".
 */
const mailbox = (e: string | null | undefined): string => {
  const m = /^([^@\s]+)@([^@\s]+\.[^@\s]+)$/.exec((e ?? "").trim().toLowerCase());
  if (!m) return "";
  const domain = m[2] === "googlemail.com" ? "gmail.com" : (m[2] ?? "");
  const local = (m[1] ?? "").replace(/\+.*$/, "");
  return `${domain === "gmail.com" ? local.replace(/\./g, "") : local}@${domain}`;
};
const OUR_MAILBOXES: readonly string[] = NOT_CUSTOMERS.emails.map(mailbox);
const ours = (address: string | null | undefined): boolean => {
  const box = mailbox(address);
  return box !== "" && OUR_MAILBOXES.includes(box);
};

export type MaybeCustomer = {
  contactId?: string | null | undefined;
  name?: string | null | undefined;
  phone?: string | null | undefined;
  email?: string | null | undefined;
  title?: string | null | undefined;
};

/**
 * True only when the record is unmistakably the shop's own or a test: it
 * carries one of our contact ids, numbers or addresses, or its name or title
 * can be nothing but a test. When in doubt it is a customer and is shown.
 */
export function notCustomer(r: MaybeCustomer): boolean {
  const list = NOT_CUSTOMERS;
  if (r.contactId && (list.contactIds as readonly string[]).includes(r.contactId)) return true;
  const phone = lastTen(r.phone);
  if (phone && (list.phones as readonly string[]).includes(phone)) return true;
  if (ours(r.email)) return true;
  const name = r.name?.trim() ?? "";
  // A record with no name of its own is often labelled with its address or
  // number: that is still the address or the number, not a spelling.
  if (
    name.includes("@")
      ? ours(name)
      : /^[\d\s()+.-]+$/.test(name) && list.phones.some((p) => p === lastTen(name))
  )
    return true;
  if (name && list.names.some((p) => p.test(name))) return true;
  const title = r.title?.trim() ?? "";
  return title !== "" && [...list.names, ...list.titles].some((p) => p.test(title));
}

/** Only real customers. */
export function customersOnly<T extends MaybeCustomer>(rows: T[]): T[] {
  return rows.filter((r) => !notCustomer(r));
}
