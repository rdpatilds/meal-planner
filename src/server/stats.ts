// The bet's numbers, worked out from the recorded events. Pure: no database, no clock.
import type { EventType, StoredEvent } from "./db";

const DAY_MS = 24 * 60 * 60 * 1000;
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
 * The five lines `bun run stats` prints. The window is the 21 days ending at `now`, split into
 * three 7-day weeks ending at `now`, oldest first. Each week includes its end and excludes its start.
 */
export function statsLines(events: StoredEvent[], now: Date): string[] {
  // Which week (0 = oldest) a moment falls in, or -1 when it is outside the window.
  const week = (at: Date): number => {
    const ago = now.getTime() - at.getTime();
    return ago < 0 || ago >= WEEKS * 7 * DAY_MS ? -1 : WEEKS - 1 - Math.floor(ago / (7 * DAY_MS));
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
