# Wave export notes (2026-12-02, read-only queries only)

- products.json: 143 products (Wave totalCount 143, 2 pages of 100). All requested fields returned.
  - 0 products have isArchived=true. Wave's `products` query was called with no archive filter; it may exclude archived products by default. Not verified — archived products may be missing.
- sales-taxes.json: 3 sales taxes (1 page). All requested fields returned.
- invoices.json: 176 invoices (Wave totalCount 176, 4 pages of 50), 281 line items. All requested fields returned; every line item has a product reference. No fields dropped.
- Money values are Wave's strings as returned (e.g. "1,540.72"); nothing converted or inferred.
- No mutations were sent.
