import { expect, test } from "bun:test";
import { relativeSlot, slotState, sortByUrgency } from "../src/lib/owner/urgency";

// Mon 7 Dec 2026, 10:00 AM New York
const now = Date.parse("2026-12-07T10:00:00-05:00");
const at = (minutes: number) => new Date(now + minutes * 60000).toISOString();

test("state for each case", () => {
  expect(slotState(at(-120), now)).toBe("past"); // two hours ago
  expect(slotState(at(-3 * 1440), now)).toBe("past"); // three days ago
  expect(slotState(at(0), now)).toBe("past"); // exactly now: can no longer be confirmed
  expect(slotState(at(1), now)).toBe("soon");
  expect(slotState(at(90), now)).toBe("soon"); // ninety minutes away
  expect(slotState(at(24 * 60), now)).toBe("soon"); // exactly 24h counts as soon
  expect(slotState(at(24 * 60 + 1), now)).toBe("later");
  expect(slotState(at(6 * 1440), now)).toBe("later");
});

test("sort: what he can still act on first, soonest first; times gone by last, most recent first", () => {
  const rs = [
    { id: "later-6d", startTime: at(6 * 1440) },
    { id: "soon-90m", startTime: at(90) },
    { id: "past-3d", startTime: at(-3 * 1440) },
    { id: "later-2d", startTime: at(2 * 1440) },
    { id: "past-2h", startTime: at(-120) },
    { id: "now", startTime: at(0) },
    { id: "soon-20h", startTime: at(20 * 60) },
  ];
  expect(sortByUrgency(rs, now).map((r) => r.id)).toEqual([
    "soon-90m",
    "soon-20h",
    "later-2d",
    "later-6d",
    "now",
    "past-2h",
    "past-3d",
  ]);
});

test("plain-words timing", () => {
  expect(relativeSlot(at(180), now)).toBe("in 3 hours");
  expect(relativeSlot(at(90), now)).toBe("in 1 hour 30 minutes");
  expect(relativeSlot(at(-120), now)).toBe("2 hours ago");
  expect(relativeSlot(at(-1440), now)).toBe("yesterday");
  expect(relativeSlot(at(-3 * 1440), now)).toBe("3 days ago");
  expect(relativeSlot(at(6 * 1440), now)).toBe("in 6 days");
  expect(relativeSlot(at(1440), now)).toBe("tomorrow");
  expect(relativeSlot(at(25), now)).toBe("in 25 minutes");
  expect(relativeSlot(at(0), now)).toBe("now");
});
