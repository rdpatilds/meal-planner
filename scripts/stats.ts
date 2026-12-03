// `bun run stats`: prints the PRD's five lines for the current week (Sunday 00:00 local time up to
// now, possibly partial) and the two full Sunday-to-Saturday weeks before it, worked out from the
// recorded events. It prints the same format whether or not any data exists yet, and on a fresh
// clone it does not create `data/`: with no database file there are simply no events.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { listEvents, openDb, type StoredEvent } from "../src/server/db";
import { statsLines } from "../src/server/stats";

const path = join(process.env.DATA_DIR ?? "data", "app.db");
let events: StoredEvent[] = [];
if (existsSync(path)) {
  const db = openDb(path);
  events = listEvents(db);
  db.close();
}
console.log(statsLines(events, new Date()).join("\n"));
