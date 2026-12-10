// A Wave customer name is a label he typed: sometimes a person, sometimes a
// business, sometimes a person plus the car or the job. A sentence is only
// built from a first name when the whole label reads as a person's name;
// otherwise the label is used whole.

/** One word of a person's name: "Maria", "O'Neil", "Anne-Marie", or an initial "J." */
const NAME_WORD = /^\p{Lu}[\p{Ll}'’-]+(\p{Lu}[\p{Ll}'’-]+)?$/u;
const INITIAL = /^\p{Lu}\.?$/u;

/** True only when the label plainly reads as a person: one to three name words, nothing else. */
export function looksLikePerson(name: string): boolean {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length < 1 || words.length > 3) return false;
  const [first, ...rest] = words;
  if (!first || !NAME_WORD.test(first)) return false;
  return rest.every((w) => NAME_WORD.test(w) || INITIAL.test(w));
}

/** What to call them in a sentence: the first name of a person, otherwise the label whole. */
export function calledAs(name: string): string {
  const whole = name.trim().replace(/\s+/g, " ");
  if (!whole) return "the customer";
  return looksLikePerson(whole) ? (whole.split(" ")[0] ?? whole) : whole;
}
