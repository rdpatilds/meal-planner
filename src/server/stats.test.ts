import { afterAll, expect, test } from "bun:test";
import type { EventType, StoredEvent } from "./db";
import { planningSessions, statsLines } from "./stats";

// Weeks are local time. Pin a zone away from UTC (CI and `bun test` often run in UTC, where local
// and UTC weeks agree) so a switch to UTC week starts fails here. Set before any fixture is built.
const previousTZ = process.env.TZ;
process.env.TZ = "America/New_York";
afterAll(() => {
  if (previousTZ === undefined) delete process.env.TZ;
  else process.env.TZ = previousTZ;
});

// Fixtures are built in that local time. December 2026: Sundays are
// 29 Nov, 6, 13 and 20 Dec. `now` is Wednesday 16 Dec, 15:00, so the weeks are
// Sun 29 Nov - Sat 5 Dec, Sun 6 - Sat 12 Dec, and Sun 13 Dec - now.
const local = (d: number, h = 12, min = 0, month = 11) => new Date(2026, month, d, h, min);
const nov = (d: number, h = 12, min = 0) => local(d, h, min, 10);
const now = local(16, 15);
const minutesAgo = (m: number) => new Date(now.getTime() - m * 60_000);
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
  [
    "a session finished before the oldest Sunday is outside the window",
    [ev("planning_started", nov(27, 20)), ev("planning_finished", nov(27, 20, 10))],
    ["0", "-", "0, 0, 0", "0"],
  ],
  [
    "a session finished just after the oldest Sunday starts counts",
    [ev("planning_started", nov(28, 23, 50)), ev("planning_finished", nov(29, 0, 30))],
    ["1", "40.0", "0, 0, 0", "0"],
  ],
  [
    "thrown out items count in their week, oldest first",
    [nov(30), local(9), local(14), local(14), local(14)].map((at) => ev("item_thrown_out", at)),
    ["0", "-", "1, 1, 3", "0"],
  ],
  [
    "events before the oldest Sunday or after now are left out",
    [ev("item_thrown_out", nov(28, 23, 59)), ev("item_thrown_out", local(17)), ev("pantry_updated", nov(20))],
    ["0", "-", "0, 0, 0", "0"],
  ],
  [
    "pantry updates count the weeks that had one",
    [ev("pantry_updated", local(1)), ev("pantry_updated", local(14)), ev("pantry_updated", local(15))],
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

const thrownLine = (events: StoredEvent[], at: Date) => statsLines(events, at)[3];

test("Saturday 23:59 and Sunday 00:01 land in different weeks; Sunday 00:00 starts a week", () => {
  const thrown = [nov(29, 0, 0), local(12, 23, 59), local(13, 0, 1)].map((at) => ev("item_thrown_out", at));
  expect(thrownLine(thrown, now)).toBe("thrown out per week, oldest first: 1, 1, 1");
  expect(thrownLine(thrown.slice(1), now)).toBe("thrown out per week, oldest first: 0, 1, 1");
});

test("the time of day the command runs does not move events between weeks", () => {
  const events = [ev("item_thrown_out", local(9, 8)), ev("item_thrown_out", local(9, 22)), ev("pantry_updated", local(14, 9))];
  const early = statsLines(events, local(16, 0, 5));
  expect(statsLines(events, local(16, 23, 55))).toEqual(early);
  expect(early.slice(3)).toEqual(["thrown out per week, oldest first: 0, 2, 0", "weeks with a pantry update: 1 of 3"]);
});

test("run early on a Sunday, the newest week is only minutes long", () => {
  const thrown = [nov(29, 0, 0), nov(28, 23, 59), local(12, 23), local(13, 0, 5)].map((at) => ev("item_thrown_out", at));
  expect(thrownLine(thrown, local(13, 0, 10))).toBe("thrown out per week, oldest first: 1, 1, 1");
});

test("a session is open after a start and closed by the finish", () => {
  const [start, finish] = session(30, 12);
  expect(planningSessions([start!]).openSince).toEqual(start!.at);
  expect(planningSessions([start!, finish!])).toEqual({ finished: [{ start: start!.at, end: finish!.at }], openSince: null });
});
