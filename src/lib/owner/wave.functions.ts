import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertOwner } from "@/server/owner/guard.server";
import { loadWaveBooks, loadWaveCatalog, waveReason } from "@/server/owner/wave.server";
import type { WaveBooks } from "./wave-map";
import type { CatalogProduct } from "./quotes";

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
export type OwnerCatalog =
  | { ok: true; products: Record<string, CatalogProduct> }
  | { ok: false; reason: string };

/** His real estimates and recorded payments, for Quotes and Money. Reads Wave; changes nothing. */
export const ownerWaveBooks = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<OwnerBooks> => {
    await assertOwner(context.supabase);
    try {
      return { ok: true, ...(await loadWaveBooks()) };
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
