// Search and filter for the list screens: pure and offline. One set of rules
// for every screen, so the same words find the same person everywhere.

/** What he typed, and the one state he asked to see (null: everything). */
export type ListSearch = { q: string; show: string | null };
export const NO_SEARCH: ListSearch = { q: "", show: null };
export const MAX_QUERY = 60;
export const SEARCH_PLACEHOLDER = "Name, phone, car or service";

/**
 * The only things a search looks at. A record number is deliberately not one
 * of them: nobody in the shop looks a customer up by "E-D102".
 */
export type Searchable = {
  name?: string | null;
  phone?: string | null;
  vehicle?: string | null;
  service?: string | null;
  /** Words on the card itself (a message, the text that was sent). */
  text?: string | null;
};

/** The query as it is kept in the address: trimmed, single spaces, bounded. */
export function cleanQuery(raw: unknown): string {
  return typeof raw === "string" ? raw.replace(/\s+/g, " ").trim().slice(0, MAX_QUERY) : "";
}

const fold = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

const digitsOf = (s: string) => s.replace(/\D/g, "");

/**
 * Digits against a phone number. The last four are what people remember, so
 * four or more digits match the end of the number; the start matches too, so
 * the list doesn't empty while he is still typing the full number.
 */
function phoneHit(phone: string | null | undefined, typed: string): boolean {
  const all = digitsOf(phone ?? "");
  if (!all || typed.length < 3) return false;
  const number = all.length >= 10 ? all.slice(-10) : all;
  if (typed.length >= 10) return number === typed.slice(-10);
  return number.startsWith(typed) || (typed.length >= 4 && number.endsWith(typed));
}

/** Every word he typed must be found in the name, phone, car, service or card text. */
export function matchesSearch(query: string, item: Searchable): boolean {
  const q = fold(cleanQuery(query));
  if (!q) return true;
  // "(908) 293-3934" and "908 293 3934" are one number, not three words.
  if (/^[\d\s().+-]+$/.test(q) && phoneHit(item.phone, digitsOf(q))) return true;
  const hay = [item.name, item.vehicle?.replace(/^On file:\s*/i, ""), item.service, item.text]
    .filter((v): v is string => !!v)
    .map(fold);
  return q
    .split(" ")
    .every(
      (word) =>
        hay.some((h) => h.includes(word)) || (/^\d+$/.test(word) && phoneHit(item.phone, word)),
    );
}

export const isSearching = (s: ListSearch): boolean => cleanQuery(s.q) !== "" || s.show !== null;

const noun = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * What is being looked at, kept apart from the screen's real total: the total
 * is always the second number and never changes with a search.
 */
export function searchStatus(o: {
  shown: number;
  total: number;
  one: string;
  many: string;
  q: string;
  filter: string | null;
}): string {
  const q = cleanQuery(o.q);
  return [
    `Showing ${o.shown} of ${noun(o.total, o.one, o.many)}`,
    ...(q ? [`matching “${q}”`] : []),
    ...(o.filter ? [`only ${o.filter}`] : []),
  ].join(" · ");
}

export const showAllLabel = (total: number, one: string, many: string) =>
  `Show all ${noun(total, one, many)}`;

/** Said in place of a blank screen: what was looked for, and that nothing matched. */
export function noMatchWords(o: { q: string; filter: string | null; elsewhere: number }): {
  title: string;
  detail: string;
} {
  const q = cleanQuery(o.q);
  if (!q)
    return {
      title: `Nothing under ${o.filter ?? "this"} right now`,
      detail: "Nothing has been removed. The rest of the list is still there.",
    };
  const where = o.filter ? `under ${o.filter}` : "on this screen";
  return {
    title: `Nothing matches “${q}”`,
    detail:
      `Nothing ${where} has that name, phone number, car or service.` +
      (o.filter && o.elsewhere > 0
        ? ` ${o.elsewhere} ${o.elsewhere === 1 ? "match is" : "matches are"} outside ${o.filter}.`
        : ""),
  };
}

/** Search kept in the address, so each tab remembers it for the session. */
export function readListSearch(s: Record<string, unknown>): { q?: string; show?: string } {
  const q = cleanQuery(s["q"]);
  const show = typeof s["show"] === "string" ? s["show"].slice(0, 40) : "";
  return { ...(q ? { q } : {}), ...(show ? { show } : {}) };
}

export const toListSearch = (s: { q?: string; show?: string }): ListSearch => ({
  q: s.q ?? "",
  show: s.show ?? null,
});

/** For a route's search updater: empty values leave the address clean. */
export const listSearchParams = (
  s: ListSearch,
): { q: string | undefined; show: string | undefined } => ({
  q: cleanQuery(s.q) || undefined,
  show: s.show ?? undefined,
});
