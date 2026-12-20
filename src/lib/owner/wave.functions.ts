import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertOwner } from "@/server/owner/guard.server";
import { loadWaveBooks, loadWaveCatalog, waveReason } from "@/server/owner/wave.server";
import type { WaveBooks } from "./wave-map";
import { markReplaced, type CatalogProduct } from "./quotes";

export type OwnerBooks =
  | ({ ok: true } & WaveBooks)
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
 * Quotes a later quote was sent in place of, read from the record of what was
 * sent. For the whole shop, whichever login sent it: the books are shared. If
 * it can't be read the quotes are still shown, unmarked, rather than hidden.
 */
async function replacedPairs(): Promise<{ oldId: string; newId: string }[]> {
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data, error } = await supabaseAdmin
      .from("assistant_sends")
      .select("wave_id, detail")
      .eq("kind", "quote")
      .eq("outcome", "sent")
      .not("wave_id", "is", null)
      .not("detail->replaces", "is", null)
      .limit(1000);
    if (error) throw new Error(error.message);
    return (data ?? []).flatMap((r) => {
      const old = (r.detail as { replaces?: { id?: unknown } } | null)?.replaces?.id;
      return typeof old === "string" && r.wave_id ? [{ oldId: old, newId: r.wave_id }] : [];
    });
  } catch (e) {
    console.error(`[owner] replaced quotes not read: ${e instanceof Error ? e.message : e}`);
    return [];
  }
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
      const books = await loadWaveBooks();
      return { ok: true, ...books, quotes: markReplaced(books.quotes, await replacedPairs()) };
    } catch (error) {
      return { ok: false, reason: waveReason(error), ...(await failingSince()) };
    }
  });

/** His real price list, for the quote builder. Reads Wave; changes nothing. */
export const ownerWaveCatalog = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<OwnerCatalog> => {
    await assertOwner(context.supabase);
    try {
      return { ok: true, products: await loadWaveCatalog() };
    } catch (error) {
      return { ok: false, reason: waveReason(error) };
    }
  });
