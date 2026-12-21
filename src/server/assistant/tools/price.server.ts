// What a service costs for a vehicle. Nothing is priced here: the lines come
// from the quote builder's own engine (buildDraftLines) over his live price
// list, and its "Price needed" is passed on as it is, never filled in.
import { z } from "zod";
import {
  SIZES,
  SIZE_LABELS,
  buildDraftLines,
  formatCents,
  guessSize,
  splitServices,
  totals,
  usableCatalog,
  type VehicleSize,
} from "@/lib/owner/quotes";
import { heldBy, holdLine } from "@/lib/owner/holds";
import type { LookTool } from "../registry.server";

const schema = z.object({
  service: z.string().trim().min(1).max(200),
  vehicle: z.string().trim().max(200).nullable(),
  size: z.enum(["car", "suv", "xl"]).nullable(),
});

export const priceTool: LookTool<z.infer<typeof schema>> = {
  name: "price_for",
  description:
    "What a service costs for a vehicle, from his own price list. Says plainly when there is no price on the list. Never estimates.",
  permission: "act",
  changes: false,
  schema,
  parameters: {
    type: "object",
    properties: {
      service: {
        type: "string",
        description:
          'The service, or several joined with " + ". Use the names in knownServices when you have them.',
      },
      vehicle: {
        type: ["string", "null"],
        description: "The car as he described it (year, make, model), or null.",
      },
      size: {
        type: ["string", "null"],
        enum: ["car", "suv", "xl", null],
        description:
          "Only when he said the size himself: car, suv, or xl (large SUV or truck). Otherwise null.",
      },
    },
    required: ["service", "vehicle", "size"],
    additionalProperties: false,
  },
  async run(args, ctx) {
    const [map, holds, everything] = await Promise.all([
      ctx.reads.priceMap(),
      ctx.reads.holds(),
      ctx.reads.priceList(),
    ]);
    // An item marked do-not-use prices nothing: its line reads "Price needed".
    const list = usableCatalog(everything);
    const known = [...new Set(map.map((r) => r.service))].sort();
    // Only the spelling is matched to his list here; the price is the engine's.
    const service = splitServices(args.service)
      .map((part) => known.find((k) => k.toLowerCase() === part.toLowerCase()) ?? part)
      .join(" + ");
    const guessed = args.size ? null : guessSize(args.vehicle);
    const sizes: VehicleSize[] = args.size ? [args.size] : guessed ? [guessed] : SIZES;
    const hold = heldBy(service, holds);
    return {
      service,
      vehicle: args.vehicle,
      sizeCameFrom: args.size
        ? "he said the size"
        : guessed
          ? "a guess from the car, not confirmed"
          : "not known, so every size is shown",
      bySize: sizes.map((size) => {
        const lines = buildDraftLines(service, size, map, list);
        const allPriced = lines.every((l) => l.unitCents !== null);
        const t = totals(lines);
        return {
          size: SIZE_LABELS[size],
          lines: lines.map((l) =>
            l.unitCents === null
              ? { name: l.name, price: null, priceNeeded: true as const }
              : { name: l.name, price: formatCents(l.unitCents), taxed: l.taxId !== null },
          ),
          // No total unless every line has a price he can stand behind.
          total: allPriced
            ? {
                beforeTax: formatCents(t.subtotal),
                stateTax: formatCents(t.tax),
                withTax: formatCents(t.total),
              }
            : null,
        };
      }),
      onHold: hold ? holdLine(hold) : null,
      knownServices: known,
      note: "priceNeeded means there is no price on his list for that line: give no number for it. Prices are from his Wave price list as it is right now.",
    };
  },
};
