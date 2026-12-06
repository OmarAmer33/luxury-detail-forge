// Snapshot of the Wave products the quote mapping uses, taken from the
// 6 Dec 2026 read-only export (.lovable/wave/products.json). Phase 1 drafts
// price from this; once Wave is linked, prices are read live instead.
import type { CatalogProduct } from "./quotes";

export const CATALOG_SNAPSHOT_DATE = "2026-12-06";

const ENTRIES: CatalogProduct[] = [
  {
    id: "QnVzaW5lc3M6NWJmOTkzNzMtZWMxNC00N2UzLWFhZDEtY2NhODY4Y2NiMDVkO1Byb2R1Y3Q6MTI0ODA2OTg3",
    name: "Elite Full Detail (Cars)",
    unitPrice: "330",
    taxed: true,
  },
  {
    id: "QnVzaW5lc3M6NWJmOTkzNzMtZWMxNC00N2UzLWFhZDEtY2NhODY4Y2NiMDVkO1Byb2R1Y3Q6MTI0ODA2OTcx",
    name: "Elite Full Detail (SUV/Pick Ups)",
    unitPrice: "380",
    taxed: true,
  },
  {
    id: "QnVzaW5lc3M6NWJmOTkzNzMtZWMxNC00N2UzLWFhZDEtY2NhODY4Y2NiMDVkO1Byb2R1Y3Q6MTI0Nzk3MTc4",
    name: "Elite Full Detail (3 Row SUVs)",
    unitPrice: "430",
    taxed: true,
  },
  {
    id: "QnVzaW5lc3M6NWJmOTkzNzMtZWMxNC00N2UzLWFhZDEtY2NhODY4Y2NiMDVkO1Byb2R1Y3Q6MTI0Nzk3MzQ0",
    name: "Elite interior detail (Cars)",
    unitPrice: "205",
    taxed: true,
  },
  {
    id: "QnVzaW5lc3M6NWJmOTkzNzMtZWMxNC00N2UzLWFhZDEtY2NhODY4Y2NiMDVkO1Byb2R1Y3Q6MTI0ODA3MDY0",
    name: "Elite Interior Detail (SUVs/Pick Ups)",
    unitPrice: "230",
    taxed: true,
  },
  {
    id: "QnVzaW5lc3M6NWJmOTkzNzMtZWMxNC00N2UzLWFhZDEtY2NhODY4Y2NiMDVkO1Byb2R1Y3Q6MTI0ODA3MDk2",
    name: "Elite Interior Detail (3 Row SUVs)",
    unitPrice: "255",
    taxed: true,
  },
  {
    id: "QnVzaW5lc3M6NWJmOTkzNzMtZWMxNC00N2UzLWFhZDEtY2NhODY4Y2NiMDVkO1Byb2R1Y3Q6MTI0Nzk3NDk4",
    name: "Elite Exterior detail (cars)",
    unitPrice: "205",
    taxed: true,
  },
  {
    id: "QnVzaW5lc3M6NWJmOTkzNzMtZWMxNC00N2UzLWFhZDEtY2NhODY4Y2NiMDVkO1Byb2R1Y3Q6MTI0ODA2ODM3",
    name: "Elite Exterior Detail (Suv/Pick up trucks)",
    unitPrice: "230",
    taxed: true,
  },
  {
    id: "QnVzaW5lc3M6NWJmOTkzNzMtZWMxNC00N2UzLWFhZDEtY2NhODY4Y2NiMDVkO1Byb2R1Y3Q6MTI0ODA2ODcw",
    name: "Elite Exterior Detail (3 Row SUVs)",
    unitPrice: "255",
    taxed: true,
  },
  {
    id: "QnVzaW5lc3M6NWJmOTkzNzMtZWMxNC00N2UzLWFhZDEtY2NhODY4Y2NiMDVkO1Byb2R1Y3Q6MTI0ODIyNTI0",
    name: "VIP Showroom Detail (cars)",
    unitPrice: "600",
    taxed: true,
  },
  {
    id: "QnVzaW5lc3M6NWJmOTkzNzMtZWMxNC00N2UzLWFhZDEtY2NhODY4Y2NiMDVkO1Byb2R1Y3Q6MTI0ODIyOTU4",
    name: "VIP Showroom Detail SUV/Trucks",
    unitPrice: "750",
    taxed: true,
  },
];

/** Wave product id -> product. The quote map table points at these ids. */
export const CATALOG_SNAPSHOT: Record<string, CatalogProduct> = Object.fromEntries(
  ENTRIES.map((p) => [p.id, p]),
);
