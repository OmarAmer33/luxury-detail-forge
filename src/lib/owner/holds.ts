// Services the shop can't do for now. Pure. The list lives in the
// service_holds table with the reason, so it is switched back on in the app,
// not in code. A held service is never hidden: it is named, with why.
export type ServiceHold = {
  name: string;
  matchWords: string[];
  reason: string;
  onHold: boolean;
  /** ISO time it was last switched. */
  changedAt: string;
};

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The hold this text falls under, if any: its name, or one of its words as a whole word. */
export function heldBy(text: string, holds: readonly ServiceHold[]): ServiceHold | null {
  const t = text.toLowerCase();
  for (const h of holds) {
    if (!h.onHold) continue;
    if (t.includes(h.name.toLowerCase())) return h;
    if (
      h.matchWords.some((w) => w.trim() && new RegExp(`\\b${escape(w.toLowerCase())}\\b`).test(t))
    )
      return h;
  }
  return null;
}

export function holdLine(h: ServiceHold): string {
  return `${h.name} is on hold. ${h.reason}`;
}

export function toHolds(
  rows: {
    name: string;
    match_words: string[];
    reason: string;
    on_hold: boolean;
    changed_at: string;
  }[],
): ServiceHold[] {
  return rows
    .map((r) => ({
      name: r.name,
      matchWords: r.match_words,
      reason: r.reason,
      onHold: r.on_hold,
      changedAt: r.changed_at,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}
