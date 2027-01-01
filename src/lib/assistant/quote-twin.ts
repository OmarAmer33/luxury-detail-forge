// One job, one person, quoted twice. On 1 Jan 2027 two quotes for $405.18 went
// out four minutes apart, one under "Mrs. Goode" and one under "vanessa good":
// two customer records, two addresses, one person. Each was a different quote
// to a different record, so the rule that stops the same quote being emailed
// twice let both through. This finds a recent quote that is probably the same
// job going to the same person again. Pure: it reads nothing and changes
// nothing; the brain hands it the shop's own record of quote emails and the
// quotes in Wave.

/** How far back an earlier quote counts. */
export const TWIN_WINDOW_MS = 24 * 60 * 60 * 1000;

/** A quote that went, may have gone or is going, as far as this check needs it. */
export type EarlierQuote = {
  /** Wave's id for it, when known. */
  id: string | null;
  /** Its number in Wave, when known. */
  number: string | null;
  /** Every name it is known under: the customer record's in Wave, and the one it was sent under. */
  names: string[];
  email: string;
  phone: string | null;
  totalCents: number | null;
  /** When it was emailed, in milliseconds. */
  at: number;
  /** "here": not sent at all; it is another quote held in the same request. */
  state: "sent" | "unsure" | "started" | "here";
};

/** The earlier quote he is told about, kept on the question as plain JSON. */
export type Twin = {
  /** "address": it went to the same email address. "name" / "phone": same total, and the same person by name or by number. */
  why: "address" | "name" | "phone";
  number: string | null;
  name: string;
  email: string;
  totalCents: number | null;
  at: string;
  state: EarlierQuote["state"];
};

const TITLES = new Set(["mr", "mrs", "ms", "miss", "mx", "dr", "sir", "madam", "mister"]);
/** A name as its words: case, accents, punctuation and titles gone. */
export function nameWords(name: string): string[] {
  return name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/['’‘`]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter((w) => w && !TITLES.has(w));
}

/** True when two words are the same or one character apart (one added, dropped or changed). */
function within1(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  const [s, l] = a.length <= b.length ? [a, b] : [b, a];
  let i = 0;
  while (i < s.length && s[i] === l[i]) i++;
  // Same length: one letter changed. One longer: one letter added.
  return s.length === l.length ? s.slice(i + 1) === l.slice(i + 1) : s.slice(i) === l.slice(i + 1);
}
/** One word of a name against another: the same, an initial, or one character apart on a word long enough to tell. */
function sameWord(a: string, b: string): boolean {
  if (a === b) return true;
  if (a.length === 1 || b.length === 1) return a[0] === b[0];
  return Math.min(a.length, b.length) >= 4 && within1(a, b);
}

/**
 * True when two names could plainly be one person's: they differ only by
 * case, spacing, punctuation, accents, a title, a first or last name one of
 * them leaves out, or one character. "Mrs. Goode" and "vanessa good" match.
 */
export function sameName(a: string, b: string): boolean {
  const x = nameWords(a);
  const y = nameWords(b);
  if (!x.length || !y.length) return false;
  const joinedX = x.join("");
  const joinedY = y.join("");
  // Spacing only ("De La Cruz" / "Delacruz"), or one character in the whole name.
  if (joinedX === joinedY) return true;
  if (Math.min(joinedX.length, joinedY.length) >= 4 && within1(joinedX, joinedY)) return true;
  // Every word of the shorter name is a word of the longer one.
  const [few, many] = x.length <= y.length ? [x, [...y]] : [y, [...x]];
  for (const w of few) {
    const at = many.findIndex((m) => sameWord(w, m));
    if (at < 0) return false;
    many.splice(at, 1);
  }
  return true;
}

/** A phone number as its last ten digits, or "" when it has fewer. */
export const tenDigits = (phone: string | null | undefined): string => {
  const d = (phone ?? "").replace(/\D/g, "");
  return d.length >= 10 ? d.slice(-10) : "";
};
const address = (email: string) => email.trim().toLowerCase();

/**
 * Every recent quote email known, newest first: the quotes Wave shows as sent
 * and the app's own record, which also knows the ones still going out or that
 * may not have gone. One the two agree on is listed once, under both names.
 */
export function earlierQuotes(
  books: readonly {
    id: string;
    number: string;
    customer: string;
    email: string;
    phone?: string | null;
    totalCents: number;
    events: readonly { type: string; at: string }[];
  }[],
  sends: readonly {
    at: string;
    outcome: "sent" | "unsure" | "started";
    recipient: string;
    recipientName: string;
    detail: unknown;
    waveId: string | null;
  }[],
  now: number,
  /** After this long a send still marked as started is taken as unfinished. */
  staleStartMs: number,
): EarlierQuote[] {
  const out: EarlierQuote[] = [];
  const byId = new Map<string, EarlierQuote>();
  for (const q of books) {
    const sent = q.events
      .filter((e) => e.type === "sent")
      .map((e) => Date.parse(e.at))
      .filter(Number.isFinite);
    if (!sent.length) continue;
    const row: EarlierQuote = {
      id: q.id,
      number: q.number || null,
      names: [q.customer],
      email: q.email,
      phone: q.phone ?? null,
      totalCents: q.totalCents,
      at: Math.max(...sent),
      state: "sent",
    };
    out.push(row);
    byId.set(q.id, row);
  }
  for (const s of sends) {
    const at = Date.parse(s.at);
    if (!Number.isFinite(at)) continue;
    const known = s.waveId ? byId.get(s.waveId) : undefined;
    if (known) {
      if (!known.names.includes(s.recipientName)) known.names.push(s.recipientName);
      continue;
    }
    const total =
      s.detail && typeof s.detail === "object"
        ? (s.detail as Record<string, unknown>)["totalCents"]
        : null;
    out.push({
      id: s.waveId,
      number: null,
      names: [s.recipientName],
      email: s.recipient,
      phone: null,
      totalCents: typeof total === "number" ? total : null,
      at,
      state: s.outcome === "started" && now - at > staleStartMs ? "unsure" : s.outcome,
    });
  }
  return out.sort((a, b) => b.at - a.at || Number(b.number !== null) - Number(a.number !== null));
}

export type QuoteToCheck = {
  name: string;
  email: string;
  totalCents: number;
  /** Numbers on file for this customer, when they were looked up. */
  phones?: readonly string[];
};

const inWindow = (e: EarlierQuote, now: number, since: number | null) =>
  now - e.at <= TWIN_WINDOW_MS && (since === null || e.at >= since);
const told = (why: Twin["why"], e: EarlierQuote, name?: string): Twin => ({
  why,
  number: e.number,
  name: name ?? e.names[0] ?? "a customer",
  email: e.email,
  totalCents: e.totalCents,
  at: new Date(e.at).toISOString(),
  state: e.state,
});

/**
 * The recent quote this one is probably a second copy of, or null.
 * - The same email address in the last 24 hours, whatever the name or total.
 * - Otherwise the same total in the last 24 hours to the same person: a name
 *   that is a plain variant of this one, or the same phone number.
 * `since`: only quotes emailed from that moment on count (he was already told
 * about the ones before it).
 */
export function twinOf(
  q: QuoteToCheck,
  earlier: readonly EarlierQuote[],
  now: number,
  since: number | null = null,
): Twin | null {
  const recent = earlier.filter((e) => inWindow(e, now, since));
  const sameAddress = recent.find((e) => address(e.email) === address(q.email));
  if (sameAddress) return told("address", sameAddress);
  const sameMoney = recent.filter((e) => e.totalCents !== null && e.totalCents === q.totalCents);
  for (const e of sameMoney) {
    const name = e.names.find((n) => sameName(n, q.name));
    if (name !== undefined) return told("name", e, e.names[0]);
  }
  const phones = new Set((q.phones ?? []).map(tenDigits).filter(Boolean));
  const samePhone = sameMoney.find((e) => phones.has(tenDigits(e.phone)));
  return samePhone ? told("phone", samePhone) : null;
}

/** True when a phone number could still decide it: a recent quote for the same total has one on it. */
export function phoneCouldMatch(
  q: QuoteToCheck,
  earlier: readonly EarlierQuote[],
  now: number,
  since: number | null = null,
): boolean {
  return earlier.some(
    (e) => inWindow(e, now, since) && e.totalCents === q.totalCents && tenDigits(e.phone) !== "",
  );
}

/** The numbers on file for the customer a quote is going to: the record with that address, or with exactly that name. */
export function phonesFor(
  q: { name: string; email: string },
  customers: readonly { name: string; email: string | null; phone: string | null }[],
): string[] {
  const name = nameWords(q.name).join(" ");
  return customers
    .filter(
      (c) =>
        (c.email !== null && address(c.email) === address(q.email)) ||
        (name !== "" && nameWords(c.name).join(" ") === name),
    )
    .map((c) => tenDigits(c.phone))
    .filter(Boolean);
}
