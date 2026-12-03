// The bet's numbers, worked out from the recorded events. Pure: no database, no clock.
import type { EventType, StoredEvent } from "./db";

const WEEKS = 3;

export type PlanningSessions = { finished: { start: Date; end: Date }[]; openSince: Date | null };

/**
 * The one rule for what a planning session is. A session runs from a `planning_started` to the
 * next `planning_finished`. Starting again before finishing replaces the open start, so the earlier
 * one never finishes and is not counted. A finish with nothing open is ignored.
 * Events must be in time order, as `listEvents` returns them.
 */
export function planningSessions(events: StoredEvent[]): PlanningSessions {
  const finished: PlanningSessions["finished"] = [];
  let openSince: Date | null = null;
  for (const { type, at } of events) {
    if (type === "planning_started") openSince = at;
    else if (type === "planning_finished" && openSince) {
      finished.push({ start: openSince, end: at });
      openSince = null;
    }
  }
  return { finished, openSince };
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/**
 * The five lines `bun run stats` prints. The window is the current week (Sunday 00:00 local time
 * up to `now`, possibly partial) and the two full Sunday-to-Saturday weeks before it, oldest first.
 * The header keeps saying 21 days, as the PRD's output does.
 */
export function statsLines(events: StoredEvent[], now: Date): string[] {
  // Sunday 00:00 local time of the week containing `now`, then the two before it, oldest first.
  // The local Date constructor normalises month and year ends and lands on local midnight across DST.
  const starts = Array.from(
    { length: WEEKS },
    (_, i) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - now.getDay() - 7 * (WEEKS - 1 - i)),
  );
  // Which week (0 = oldest) a moment falls in, or -1 when it is outside the window.
  const week = (at: Date): number => {
    if (at < starts[0]! || at > now) return -1;
    let w = WEEKS - 1;
    while (at < starts[w]!) w--;
    return w;
  };
  const perWeek = (type: EventType): number[] => {
    const counts: number[] = Array(WEEKS).fill(0);
    for (const e of events) {
      const w = week(e.at);
      if (e.type === type && w >= 0) counts[w]!++;
    }
    return counts;
  };

  const minutes = planningSessions(events)
    .finished.filter((s) => week(s.end) >= 0)
    .map((s) => (s.end.getTime() - s.start.getTime()) / 60_000);
  const mid = median(minutes);
  return [
    `Pantry Pilot stats (last ${WEEKS * 7} days)`,
    `planning sessions finished: ${minutes.length}`,
    `median planning minutes: ${mid === null ? "-" : mid.toFixed(1)}`,
    `thrown out per week, oldest first: ${perWeek("item_thrown_out").join(", ")}`,
    `weeks with a pantry update: ${perWeek("pantry_updated").filter((n) => n > 0).length} of ${WEEKS}`,
  ];
}
