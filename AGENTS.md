# Project rules

- Booking persistence is the success boundary; CRM and email are bounded, best-effort operations so provider failures cannot invalidate saved bookings.
- Booking endpoint tests run offline with mocked database, router, and fetch using Bun's built-in test runner; this prevents live bookings without adding packages.