// Matching a name he said to the names on file. Pure. A change is only ever
// made for exactly one match: none or several changes nothing.
const words = (s: string): string[] =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .split(/\s+/)
    .filter(Boolean);

/** Every word he said is in the name, or starts one of its words (three letters or more). */
export function nameMatches(said: string, name: string): boolean {
  const q = words(said);
  const n = words(name);
  return (
    q.length > 0 && q.every((w) => n.some((x) => x === w || (w.length >= 3 && x.startsWith(w))))
  );
}

/** The same name, whole: every word, in order, nothing more. Never a part match. */
export const sameName = (a: string, b: string): boolean =>
  words(a).length > 0 && words(a).join(" ") === words(b).join(" ");

export type Picked<T> = { one: T } | { none: true } | { many: T[] };

/** Exactly one match, or none, or the list. A full-name match wins over part matches. */
export function pickOne<T>(
  said: string,
  items: readonly T[],
  nameOf: (item: T) => string,
): Picked<T> {
  const hits = items.filter((i) => nameMatches(said, nameOf(i)));
  const exact = hits.filter((i) => words(nameOf(i)).join(" ") === words(said).join(" "));
  const pool = exact.length ? exact : hits;
  const first = pool[0];
  if (!first) return { none: true };
  return pool.length === 1 ? { one: first } : { many: pool };
}

/** "13:30" to minutes after midnight, or null. */
export function clockMinutes(text: string): number | null {
  const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(text.trim());
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}
