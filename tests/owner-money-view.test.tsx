import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { MoneyView } from "../src/components/owner/MoneyView";
import { BOOKED_NOTE, moneySummary } from "../src/lib/owner/money";

// The shop started using the app long before these tests' dates, unless a test says otherwise.
const STARTED = "2026-01-01T12:00:00Z";

// Wednesday 9 Dec 2026, noon in New York.
const NOW = Date.parse("2026-12-09T17:00:00Z");

const render = (bookedCount: number | null, wave: boolean) =>
  renderToStaticMarkup(
    <MoneyView
      summary={moneySummary(
        wave
          ? { wave: { quotes: [], payments: [] }, bookedCount, startedAt: STARTED }
          : { wave: null, bookedCount, startedAt: STARTED },
        NOW,
      )}
      onBucket={() => {}}
    />,
  );

test("a booked job count reads as a deliberate number, not an error", () => {
  const html = render(3, true);
  expect(html).toContain("3 jobs");
  expect(html).toContain(BOOKED_NOTE);
  // The old amber explanation must not come back on any path.
  expect(html).not.toContain("don't carry a price");
});

test("when the jobs can't be read, booked says so and shows no dollar figure", () => {
  const html = render(null, false);
  // Rendered markup escapes the apostrophe, so check the part after it.
  expect(html).toContain("read your jobs from the CRM just now");
  // The standing promise nothing was going to keep is gone for good.
  expect(html).not.toContain("loaded yet");
  expect(html).not.toContain("$0");
});
