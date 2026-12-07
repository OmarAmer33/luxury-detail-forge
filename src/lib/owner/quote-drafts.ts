// Saved quote drafts: shape, validation and a debounced saver that never drops
// the last edit. Pure and offline; the database calls are in quotes.functions.ts.
import { z } from "zod";
import { STATE_TAX_ID, type QuoteLine, type VehicleSize } from "./quotes";

export const lineSchema = z.object({
  key: z.string().max(10),
  productId: z.string().max(200).nullable(),
  name: z.string().min(1).max(200),
  quantity: z.number().int().min(1).max(99),
  unitCents: z.number().int().min(0).max(100_000_000).nullable(),
  source: z.enum(["catalog", "owner", "needed"]),
  taxId: z.literal(STATE_TAX_ID).nullable(),
});

export const draftInputSchema = z.object({
  inquiryId: z.string().min(1).max(200),
  size: z.enum(["car", "suv", "xl"]).nullable(),
  lines: z.array(lineSchema).max(30),
  /** The inquiry's requested service, kept with any price he types. */
  service: z.string().max(200).nullable().optional(),
});

export type SavedDraft = {
  inquiryId: string;
  size: VehicleSize | null;
  lines: QuoteLine[];
  updatedAt: string; // ISO
};

/** A stored row back to a draft. A row that no longer validates is dropped, never half-restored. */
export function parseDraftRow(row: {
  inquiry_id: string;
  size: string | null;
  lines: unknown;
  updated_at: string;
}): SavedDraft | null {
  const r = draftInputSchema.safeParse({
    inquiryId: row.inquiry_id,
    size: row.size,
    lines: row.lines,
  });
  if (!r.success) return null;
  return { ...r.data, updatedAt: new Date(row.updated_at).toISOString() };
}

export const DRAFT_SAVE_DELAY_MS = 800;

type Timers = {
  set: (fn: () => void, ms: number) => unknown;
  clear: (id: unknown) => void;
};
const realTimers: Timers = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
};

/**
 * Coalesces rapid edits into one save after `delay` of quiet. The newest value
 * always wins; flush() saves it immediately (sheet closed, app backgrounded).
 * A failed save keeps the value so the next push or flush retries it.
 */
export function createDebouncedSaver<T>(
  save: (v: T) => Promise<void>,
  opts: {
    delay?: number;
    timers?: Timers;
    onSaved?: (at: number) => void;
    onError?: () => void;
  } = {},
) {
  const delay = opts.delay ?? DRAFT_SAVE_DELAY_MS;
  const timers = opts.timers ?? realTimers;
  let pending: { v: T } | null = null;
  let timer: unknown = null;
  let inflight: Promise<void> = Promise.resolve();

  const run = (): Promise<void> => {
    if (timer !== null) timers.clear(timer);
    timer = null;
    inflight = inflight.then(async () => {
      if (!pending) return;
      const { v } = pending;
      pending = null;
      try {
        await save(v);
        opts.onSaved?.(Date.now());
      } catch {
        if (!pending) pending = { v }; // keep it unless a newer edit arrived
        opts.onError?.();
      }
    });
    return inflight;
  };

  return {
    push(v: T) {
      pending = { v };
      if (timer !== null) timers.clear(timer);
      timer = timers.set(() => void run(), delay);
    },
    flush: run,
    hasPending: () => pending !== null,
  };
}

// ---- Keeping and clearing drafts ------------------------------------------

/** Untouched drafts are cleared after this long; a quote can sit for two months. */
export const STALE_DRAFT_DAYS = 90;

/** Lines carrying a price he typed himself: the only record of what he charges for that work. */
export function ownerPricedLines(lines: QuoteLine[]): QuoteLine[] {
  return lines.filter((l) => l.source === "owner" && l.unitCents !== null);
}

export type ClearReason = "sent" | "declined" | "stale";

/**
 * Whether a draft may be cleared. Never when it holds a price he typed;
 * otherwise on send or decline (both confirmed acts), or after 90 untouched days.
 */
export function mayClearDraft(
  draft: { lines: QuoteLine[]; updatedAt: string },
  reason: ClearReason,
  now: number,
): boolean {
  if (ownerPricedLines(draft.lines).length > 0) return false;
  if (reason !== "stale") return true;
  return now - Date.parse(draft.updatedAt) >= STALE_DRAFT_DAYS * 86_400_000;
}

/** Rows for the permanent owner-price record (service, size, his price, when). */
export function ownerPriceRecords(
  d: { inquiryId: string; size: VehicleSize | null; lines: QuoteLine[]; service?: string | null },
  at: string,
) {
  return ownerPricedLines(d.lines).map((l) => ({
    inquiry_id: d.inquiryId,
    line_key: l.key,
    line_name: l.name,
    service: d.service ?? null,
    size: d.size,
    quantity: l.quantity,
    unit_cents: l.unitCents as number,
    set_at: at,
  }));
}

// ---- When a draft comes into being ----------------------------------------

export type DraftValue = { size: VehicleSize | null; lines: QuoteLine[] };

/** Something he entered: a confirmed vehicle size or at least one line. */
export function draftHasInput(v: DraftValue): boolean {
  return v.size !== null || v.lines.length > 0;
}

export const draftFingerprint = (v: DraftValue): string => JSON.stringify([v.size, v.lines]);

/**
 * Whether an edit should be saved. Opening the sheet is not an edit, so an
 * untouched sheet leaves no trace; and a draft is only created by real input.
 * `last` is what is stored (or what the sheet opened with when nothing is).
 */
export function shouldSaveDraft(
  last: { exists: boolean; print: string },
  next: DraftValue,
): boolean {
  if (draftFingerprint(next) === last.print) return false;
  return last.exists || draftHasInput(next);
}
