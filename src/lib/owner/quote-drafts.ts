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
