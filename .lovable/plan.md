# Read-only Wave admin endpoint: POST /api/admin/wave-read

## Files to add (new files only)
1. `src/routes/api/admin/wave-read.ts`: the server route (a POST handler only, with no UI component).
2. `src/lib/wave-read.server.ts`: the Wave query strings, the pagination loop, the invoice-field fallback and the constant-time key check. The `.server.ts` suffix keeps it out of client bundles. Only the route handler imports it.
3. `tests/wave-read.test.ts`: offline Bun tests with a mocked `fetch` and no live Wave calls. They follow the project's existing test pattern.

No other files change. `src/routeTree.gen.ts` regenerates automatically when the new route file appears. That adds one `/api/admin/wave-read` entry, and I do not edit that file by hand.

## Route registration
`createFileRoute("/api/admin/wave-read")({ server: { handlers: { POST } } })`. There are no GET or OPTIONS handlers and no CORS headers. No navigation, `Link` or sitemap entry points to it.

## Secrets
- I would ask for `WAVE_FULL_ACCESS_TOKEN` and `WAVE_ADMIN_KEY` through the secure secret form. Their values are never put in code, chat or logs.
- Both are read inside the handler with `process.env['WAVE_FULL_ACCESS_TOKEN']` and `process.env['WAVE_ADMIN_KEY']`. They are never read at module level, which returns undefined on the Workers runtime.
- If either secret is missing, the handler returns a 500 with a generic message.

## Request flow
1. **Auth first:** the handler hashes the `x-admin-key` header and `WAVE_ADMIN_KEY` with SHA-256, then compares the two hashes with `timingSafeEqual` from `node:crypto`. The project's cron-auth helper already uses this pattern. A missing header or a mismatch returns `401` with an empty body.
2. **Validate the body:** Zod checks for `{ resource: "products" | "salesTaxes" | "invoices" }`. Anything else returns 400.
3. **Call Wave:** `POST https://gql.waveapps.com/graphql/public` with `Authorization: Bearer <token>` and the constant `businessId`.
   - **products:** pages of 100, fetched until `currentPage >= totalPages`. All nodes come back in one array.
   - **salesTaxes:** one query (page 1, pageSize 100).
   - **invoices:** pages of 50, paginated the same way. If Wave rejects a field in the `items` selection, the handler drops the field named in the error and tries again. If the error names no field, it drops fields in this order: `product{id name}`, `total{value}`, `unitPrice`, `quantity`. The response lists the dropped fields in `droppedItemFields`.
   - A page cap (for example 200 pages) prevents an endless loop.
4. **Response:** `{ resource, totalCount, items: [...], droppedItemFields? }`.
5. **Wave failure:** the handler returns `{ waveStatus, errors }` with Wave's HTTP status and the GraphQL `errors` array exactly as Wave sent it. A 2xx response that contains `errors` is treated as a failure too. Log lines include only the resource, status and page, never the token or headers.

## Read-only guarantee
All three query strings are fixed `query` operations in the server file, and the caller cannot supply any GraphQL. A unit test checks that no query contains `mutation`.

## Existing booking path
Nothing under `src/routes/api/public/` changes, and neither do the booking form, `src/components/`, other routes, the CRM/Resend logic or the tracking. The new code and the booking code don't import each other.

## Tests (offline)
- A wrong or missing key gets a 401 with an empty body.
- An invalid `resource` gets a 400.
- Products are combined across several mocked pages.
- A Wave error returns its status and `errors` array exactly as sent, and the token does not appear in the response.
- A rejected invoice item field ends up in `droppedItemFields`.

## Notes and assumptions
- Wave is also available as a built-in connector, which would avoid storing a token. I'll follow your direct-token approach as specified.
- The published site is public, so the only protection on this endpoint is the admin key. Use a long random value for `WAVE_ADMIN_KEY`.
- Field names come from your queries. I'll check them against Wave only after the secrets are added, using read queries only, and report any differences.
