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

test("confirm review names the customer and states the email they get", () => {
  const html = renderToStaticMarkup(
    <RequestSheet
      sheet={{ kind: "confirm", r: request }}
      actions={actions}
      offline={false}
      onClose={() => {}}
    />,
  );
  expect(html).toContain(request.name);
  expect(html).not.toMatch(/No text or email will be sent|no message sent|none<\/strong>/);
  expect(html).toContain("still gets an email from the appointments system within seconds");
  expect(html).toMatch(/Confirm appointment — emails [A-Z]/);
});

test("reschedule review states the email the customer gets", () => {
  const html = renderToStaticMarkup(
    <RequestSheet
      sheet={{ kind: "reschedule", r: request }}
      actions={actions}
      offline={false}
      onClose={() => {}}
    />,
  );
  expect(html).toContain(request.name);
  expect(html).not.toMatch(/No text or email will be sent|no message sent|none<\/strong>/);
  expect(html).toContain("still gets an email from the appointments system within seconds");
  expect(html).toMatch(/Move appointment — emails [A-Z]/);
});

test("decline makes him call or text: no way to remove the request in silence", () => {
  const html = renderToStaticMarkup(
    <RequestSheet
      sheet={{ kind: "decline", r: request }}
      actions={actions}
      offline={false}
      onClose={() => {}}
    />,
  );
  expect(html).toContain(`Decline ${request.name}?`);
  expect(html).toContain("stays here until you do one");
  // The call button dials the customer.
  expect(html).toMatch(/href="tel:\+?\d+"[^>]*>Call /);
  // Nothing removes the request until he has called (or the text has gone).
  expect(html).not.toContain("— remove the request");
  expect(html).toContain("already called");
  // Texting is off here, so the text button is locked and says why.
  expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Text [^<]+ and remove the request/);
  expect(html).toContain("Texting customers is switched off, so call instead.");
  expect(html).toContain("Keep request");
});

test("relative slot wording changes against the live clock even for the same fetched value", () => {
  const start = new Date(NOW + 90 * 60000).toISOString();
  expect(relativeSlot(start, NOW)).toBe("in 1 hour 30 minutes");
  expect(relativeSlot(start, NOW + 2 * 3600000)).toBe("30 minutes ago");
});
