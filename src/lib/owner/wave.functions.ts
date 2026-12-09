import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertOwner } from "@/server/owner/guard.server";
import { loadWaveBooks, loadWaveCatalog, waveReason } from "@/server/owner/wave.server";
import type { WaveBooks } from "./wave-map";
import type { CatalogProduct } from "./quotes";

export type OwnerBooks = ({ ok: true } & WaveBooks) | { ok: false; reason: string };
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
      return { ok: false, reason: waveReason(error) };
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
