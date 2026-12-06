// Draft keeping rules applied to the database. Owner-scoped by row-level security.
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  mayClearDraft,
  parseDraftRow,
  type ClearReason,
  type SavedDraft,
} from "@/lib/owner/quote-drafts";

type Row = { inquiry_id: string; size: string | null; lines: unknown; updated_at: string };

/** Clears one draft when the keeping rules allow it. Never throws: clearing is housekeeping. */
export async function clearDraftIfAllowed(
  supabase: SupabaseClient,
  ownerId: string,
  inquiryId: string,
  reason: ClearReason,
  now = Date.now(),
): Promise<boolean> {
  try {
    const { data } = await supabase
      .from("quote_drafts")
      .select("inquiry_id,size,lines,updated_at")
      .eq("owner_id", ownerId)
      .eq("inquiry_id", inquiryId)
      .maybeSingle();
    if (!data) return false;
    const d = parseDraftRow(data as Row);
    // A row that no longer parses is kept: it may still hold a price he typed.
    if (!d || !mayClearDraft(d, reason, now)) return false;
    const { error } = await supabase
      .from("quote_drafts")
      .delete()
      .eq("owner_id", ownerId)
      .eq("inquiry_id", inquiryId);
    return !error;
  } catch {
    return false;
  }
}

/** Splits drafts into ones to keep and stale ones to clear (90 untouched days, no typed prices). */
export function partitionStale(drafts: SavedDraft[], now: number) {
  const keep: SavedDraft[] = [];
  const stale: string[] = [];
  for (const d of drafts) {
    if (mayClearDraft(d, "stale", now)) stale.push(d.inquiryId);
    else keep.push(d);
  }
  return { keep, stale };
}
