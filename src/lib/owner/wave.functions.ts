import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertOwner } from "@/server/owner/guard.server";
import { loadWaveBooks, loadWaveCatalog, waveReason } from "@/server/owner/wave.server";
import type { WaveBooks } from "./wave-map";
import { markReplaced, usableCatalog, type CatalogProduct } from "./quotes";

export type OwnerBooks =
  | ({ ok: true } & Omit<WaveBooks, "testQuotes">)
  /** `since` says how long Wave has been unreadable, when the record knows. */
  | { ok: false; reason: string; since?: string };

/** How long it has been failing, from the stored record. Never fails the caller. */
async function failingSince(): Promise<{ since?: string }> {
  try {
    const { readWaveHealth } = await import("@/server/owner/wave-health.server");
    const { waveSinceLine } = await import("./wave-health");
    const row = await readWaveHealth();
    const line = row ? waveSinceLine(row) : "";
    return line ? { since: line } : {};
  } catch {
    return {};
  }
}
/**
 * Quotes a later quote was sent in place of, read from the permanent send
 * record for the whole shop. An unreadable record is not a guess that nothing
 * was replaced: the quotes read fails rather than showing duplicate open money.
 */
async function replacedPairs(): Promise<{ oldId: string; newId: string }[]> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const pairs: { oldId: string; newId: string }[] = [];
  let offset = 0;
  for (;;) {
    const { data, error } = await supabaseAdmin
      .from("assistant_sends")
      .select("wave_id, detail")
      .eq("kind", "quote")
      .eq("outcome", "sent")
      .not("wave_id", "is", null)
      .not("detail->replaces", "is", null)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(offset, offset + 199);
    if (error) throw new Error(`Replaced quotes could not be read: ${error.message}`);
    if (!data?.length) break;
    for (const r of data) {
      const old = (r.detail as { replaces?: { id?: unknown } } | null)?.replaces?.id;
      if (typeof old === "string" && r.wave_id) pairs.push({ oldId: old, newId: r.wave_id });
    }
    offset += data.length;
  }
  return pairs;
}
export type OwnerCatalog =
  | { ok: true; products: Record<string, CatalogProduct> }
  | { ok: false; reason: string };

/** His real estimates and recorded payments, for Quotes and Money. Reads Wave; changes nothing. */
export const ownerWaveBooks = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<OwnerBooks> => {
    await assertOwner(context.supabase);
    try {
      // Quotes written for our own test records never leave the server: they are
      // in no list and no figure on any screen.
      const { testQuotes: _ours, ...books } = await loadWaveBooks();
      return { ok: true, ...books, quotes: markReplaced(books.quotes, await replacedPairs()) };
    } catch (error) {
      return {
        ok: false,
        reason:
          error instanceof Error && error.message.startsWith("Replaced quotes")
            ? "Could not check which quotes have been replaced. Open quotes are not shown until that can be checked."
            : waveReason(error),
        ...(await failingSince()),
      };
    }
  });

/** His real price list, for the quote builder. Reads Wave; changes nothing. */
export const ownerWaveCatalog = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<OwnerCatalog> => {
    await assertOwner(context.supabase);
    try {
      // An item marked do-not-use is never offered in the quote builder.
      return { ok: true, products: usableCatalog(await loadWaveCatalog()) };
    } catch (error) {
      return { ok: false, reason: waveReason(error) };
    }
  });
