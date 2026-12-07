import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { RequestSheet, type RequestActions } from "../src/components/owner/RequestsView";
import { makeDemoRequests } from "../src/lib/owner/demo-fixtures";
import { relativeSlot } from "../src/lib/owner/urgency";

const NOW = Date.parse("2026-12-07T00:13:00Z");
const request = makeDemoRequests(NOW)[0]!;
const actions: RequestActions = {
  confirm: async () => {},
  reschedule: async () => {},
  decline: async () => {},
};

test("confirm review names the customer and states that no message is sent", () => {
  const html = renderToStaticMarkup(
    <RequestSheet
      sheet={{ kind: "confirm", r: request }}
      actions={actions}
      offline={false}
      onClose={() => {}}
    />,
  );
  expect(html).toContain(request.name);
  expect(html).toContain("No text or email will be sent");
  expect(html).toContain("Confirm appointment — no message sent");
});

test("reschedule review states its exact notification effect", () => {
  const html = renderToStaticMarkup(
    <RequestSheet
      sheet={{ kind: "reschedule", r: request }}
      actions={actions}
      offline={false}
      onClose={() => {}}
    />,
  );
  expect(html).toContain(request.name);
  expect(html).toContain("Customer message: <strong>none</strong>");
  expect(html).toContain("Move appointment — no message sent");
});

test("decline names the customer, says deletion and no message, and puts Keep first", () => {
  const html = renderToStaticMarkup(
    <RequestSheet
      sheet={{ kind: "decline", r: request }}
      actions={actions}
      offline={false}
      onClose={() => {}}
    />,
  );
  expect(html).toContain(`Decline ${request.name}?`);
  expect(html).toContain("permanently deletes");
  expect(html).toContain("No text or email will be sent");
  expect(html.indexOf("Keep request")).toBeLessThan(html.indexOf("Delete"));
});

test("relative slot wording changes against the live clock even for the same fetched value", () => {
  const start = new Date(NOW + 90 * 60000).toISOString();
  expect(relativeSlot(start, NOW)).toBe("in 1 hour 30 minutes");
  expect(relativeSlot(start, NOW + 2 * 3600000)).toBe("30 minutes ago");
});
