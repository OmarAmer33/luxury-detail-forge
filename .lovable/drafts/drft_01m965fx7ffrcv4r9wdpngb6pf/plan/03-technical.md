## Technical details

- Wave calls found: `customerCreate`, `invoiceCreate` (items need `productId`; `invoiceNumber`, `poNumber`, `memo` settable), `invoiceApprove`, `invoiceSend`, `invoiceMarkSent`, `invoicePaymentCreateManual` (`invoiceId`, `paymentAccountId`, `amount`, `paymentDate`, `paymentMethod`, `exchangeRate`, `memo`), `invoicePaymentPatch`, `invoicePaymentDelete`, `estimateCreate`, `estimateSend`, `estimateMarkAccepted`, `convertEstimateToInvoice`, `estimateDepositPaymentCreateManual`.
- Read-back: `business.invoices(invoiceNumber:, sourceId:)`, `business.invoice(id).payments { id amount paymentDate memo }`, `business.customers(email:)`.
- Granted scopes: `invoice:*`, `estimate:*`, `customer:*`, `product:*`, `transaction:*`, `account:*`.
- New tables: `jobs`, `job_money_events` (unique event key, Wave id, state), `wave_writes` (claim-first log), `collection_settings`; owner-only access, no delete on ledger rows.
- New module `src/server/owner/wave-write.server.ts`, import-restricted by ESLint and a test, behind a `WAVE_WRITES_ENABLED` switch plus the live-host check.
