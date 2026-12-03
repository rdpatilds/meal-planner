import { expect, test } from "bun:test";
import type { EventType, StoredEvent } from "./db";
import { planningSessions, statsLines } from "./stats";

const now = new Date("2026-12-20T18:00:00Z");
const minutesAgo = (m: number) => new Date(now.getTime() - m * 60_000);
const daysAgo = (d: number) => minutesAgo(d * 24 * 60);
const ev = (type: EventType, at: Date): StoredEvent => ({ type, at });
const session = (startedMinutesAgo: number, length: number) => [
  ev("planning_started", minutesAgo(startedMinutesAgo)),
  ev("planning_finished", minutesAgo(startedMinutesAgo - length)),
];

// The lines that change with the data: sessions, median, thrown out, pantry weeks.
const cases: [string, StoredEvent[], [string, string, string, string]][] = [
  ["no events", [], ["0", "-", "0, 0, 0", "0"]],
  ["one start, then a finish 12 minutes later", session(30, 12), ["1", "12.0", "0, 0, 0", "0"]],
  ["a start that never finished", [ev("planning_started", minutesAgo(30))], ["0", "-", "0, 0, 0", "0"]],
  [
    "start, start, finish counts once, from the second start",
    [ev("planning_started", minutesAgo(60)), ...session(20, 8)],
    ["1", "8.0", "0, 0, 0", "0"],
  ],
  ["a finish with nothing started", [ev("planning_finished", minutesAgo(5))], ["0", "-", "0, 0, 0", "0"]],
  ["an odd count takes the middle", [...session(300, 30), ...session(200, 10), ...session(100, 20)], ["3", "20.0", "0, 0, 0", "0"]],
  ["an even count takes the mean of the middle two", [...session(200, 10), ...session(100, 20)], ["2", "15.0", "0, 0, 0", "0"]],
  ["a session finished 22 days ago is outside the window", session(22 * 24 * 60 + 10, 10), ["0", "-", "0, 0, 0", "0"]],
  [
    "thrown out items count in their week, oldest first",
    [20, 10, 1, 1, 1].map((d) => ev("item_thrown_out", daysAgo(d))),
    ["0", "-", "1, 1, 3", "0"],
  ],
  [
    "events older than 21 days or after now are left out",
    [ev("item_thrown_out", daysAgo(21)), ev("item_thrown_out", daysAgo(-1)), ev("pantry_updated", daysAgo(25))],
    ["0", "-", "0, 0, 0", "0"],
  ],
  [
    "pantry updates count the weeks that had one",
    [ev("pantry_updated", daysAgo(20)), ev("pantry_updated", daysAgo(2)), ev("pantry_updated", daysAgo(1))],
    ["0", "-", "0, 0, 0", "2"],
  ],
];

test.each(cases)("%s", (_label, events, [n, median, thrown, pantry]) => {
  expect(statsLines(events, now)).toEqual([
    "Pantry Pilot stats (last 21 days)",
    `planning sessions finished: ${n}`,
    `median planning minutes: ${median}`,
    `thrown out per week, oldest first: ${thrown}`,
    `weeks with a pantry update: ${pantry} of 3`,
  ]);
});

test("a session is open after a start and closed by the finish", () => {
  const [start, finish] = session(30, 12);
  expect(planningSessions([start!]).openSince).toEqual(start!.at);
  expect(planningSessions([start!, finish!])).toEqual({ finished: [{ start: start!.at, end: finish!.at }], openSince: null });
});
