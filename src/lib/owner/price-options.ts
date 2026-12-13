// Prices he can tap into a quote line instead of typing them. Pure.
// Two sources only, both his: figures he confirmed himself (the stated_prices
// table) and the window tint table printed on his website ("Website is
// correct"). Nothing here is filled in for him: a line stays "Price needed"
// until he taps one or types his own, because one service can have several
// prices (5-year and 2-year ceramic) and only he knows which applies.
import { TINT_PRICES } from "@/lib/tint-prices";
import { SIZE_LABELS, toCents, type QuoteLine, type VehicleSize } from "./quotes";

export type StatedPrice = {
  label: string;
  /** Lower-case words that must appear in the line's name. */
  appliesTo: string;
  /** null: he gave one figure, with no size. */
  size: VehicleSize | null;
  unitCents: number;
  statedOn: string;
};

export type PriceOption = {
  label: string;
  cents: number;
  /** Where the figure comes from, said on the button's caption. */
  from: string;
  /** The line's name once tapped. */
  lineName: string;
};

const FILMS = [
  ["standard", "Standard"],
  ["carbon", "Carbon"],
  ["ceramic", "Ceramic"],
] as const;

export function tintOptions(): PriceOption[] {
  return TINT_PRICES.flatMap((row) =>
    FILMS.flatMap(([key, film]) => {
      const cents = toCents(row[key]);
      if (cents === null) return [];
      const label = `${row.service} · ${film}`;
      return [{ label, cents, from: "your website's tint prices", lineName: label }];
    }),
  );
}

export function priceOptions(
  lineName: string,
  size: VehicleSize | null,
  stated: readonly StatedPrice[],
): PriceOption[] {
  const name = lineName.toLowerCase();
  const own = stated
    .filter((p) => name.includes(p.appliesTo.toLowerCase()))
    .filter((p) => p.size === null || p.size === size)
    .map((p) => ({
      label: p.label,
      cents: p.unitCents,
      from: "a price you confirmed",
      lineName: size ? `${p.label} (${SIZE_LABELS[size]})` : p.label,
    }));
  return /\btint/.test(name) ? [...own, ...tintOptions()] : own;
}

/** His tap: the line takes that name and price, as a price of his own. */
export function applyPriceOption(lines: QuoteLine[], key: string, opt: PriceOption): QuoteLine[] {
  return lines.map((l) =>
    l.key === key ? { ...l, name: opt.lineName, unitCents: opt.cents, source: "owner" } : l,
  );
}

export function toStatedPrices(
  rows: {
    label: string;
    applies_to: string;
    size: string | null;
    unit_cents: number;
    stated_on: string;
  }[],
): StatedPrice[] {
  return rows.map((r) => ({
    label: r.label,
    appliesTo: r.applies_to,
    size: r.size === "car" || r.size === "suv" || r.size === "xl" ? r.size : null,
    unitCents: r.unit_cents,
    statedOn: r.stated_on,
  }));
}
