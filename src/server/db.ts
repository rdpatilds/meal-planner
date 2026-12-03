import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { matchKey, type IngredientLine, type PantryMark } from "./grocery";

// Every event the app records, named once. The server writes them and `bun run stats` reads them,
// so both import this list instead of typing the strings. Add your product's events here.
export const EVENT_TYPES = ["opened", "pantry_updated"] as const;
export type EventType = (typeof EVENT_TYPES)[number];

// The days of the one current week, in order, named once. The UI reads them from the server.
export const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;
export type Weekday = (typeof WEEKDAYS)[number];

export type Recipe = { id: number; name: string; ingredients: IngredientLine[] };
export type PlanDay = { day: Weekday; entries: { id: number; recipeId: number; recipeName: string }[] };
export type PantryItem = PantryMark & { id: number };

// One SQLite file holds the app's data. Tables are created here, and schema changes
// are additive: add a table or a column, never drop or rename one.
export function openDb(path: string): Database {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path, { create: true });
  db.exec("PRAGMA journal_mode = WAL;");
  // Per connection: without it, deleting a recipe would leave its ingredients and plan entries.
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec(`CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    type TEXT NOT NULL,
    at TEXT NOT NULL
  );`);
  db.exec(`CREATE TABLE IF NOT EXISTS recipes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    created_at TEXT NOT NULL
  );`);
  db.exec(`CREATE TABLE IF NOT EXISTS ingredients (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    recipe_id INTEGER NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    name TEXT NOT NULL,
    quantity REAL,
    unit TEXT
  );`);
  db.exec(`CREATE TABLE IF NOT EXISTS plan_entries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    day TEXT NOT NULL,
    recipe_id INTEGER NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL
  );`);
  // What the owner has at home. `key` is grocery.ts's matchKey, computed in TypeScript (SQLite's
  // lower() only folds ASCII), so marking the same name and unit twice keeps one row.
  db.exec(`CREATE TABLE IF NOT EXISTS pantry_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    key TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    unit TEXT,
    created_at TEXT NOT NULL
  );`);
  return db;
}

export function recordEvent(db: Database, type: EventType, at = new Date()): void {
  db.query("INSERT INTO events (type, at) VALUES (?, ?)").run(type, at.toISOString());
}

/** How many events of each type were recorded. Types with none still appear, with 0. */
export function countEvents(db: Database): Record<EventType, number> {
  const counts = Object.fromEntries(EVENT_TYPES.map((t) => [t, 0])) as Record<EventType, number>;
  const rows = db.query("SELECT type, COUNT(*) AS n FROM events GROUP BY type").all() as { type: string; n: number }[];
  for (const row of rows) {
    if ((EVENT_TYPES as readonly string[]).includes(row.type)) counts[row.type as EventType] = row.n;
  }
  return counts;
}

/** Save a recipe and its ingredient lines together. Callers pass trimmed, validated values. */
export function addRecipe(db: Database, recipe: { name: string; ingredients: IngredientLine[] }): number {
  return db.transaction(() => {
    const { id } = db
      .query("INSERT INTO recipes (name, created_at) VALUES (?, ?) RETURNING id")
      .get(recipe.name, new Date().toISOString()) as { id: number };
    const insert = db.query("INSERT INTO ingredients (recipe_id, position, name, quantity, unit) VALUES (?, ?, ?, ?, ?)");
    recipe.ingredients.forEach((line, i) => insert.run(id, i, line.name, line.quantity, line.unit));
    return id;
  })();
}

/** Delete a recipe; its ingredients and plan entries go with it. False when there was none. */
export function deleteRecipe(db: Database, id: number): boolean {
  return db.query("DELETE FROM recipes WHERE id = ?").run(id).changes > 0;
}

export function listRecipes(db: Database): Recipe[] {
  const recipes = db.query("SELECT id, name FROM recipes ORDER BY name COLLATE NOCASE, id").all() as { id: number; name: string }[];
  const lines = db.query("SELECT name, quantity, unit FROM ingredients WHERE recipe_id = ? ORDER BY position");
  return recipes.map((r) => ({ ...r, ingredients: lines.all(r.id) as IngredientLine[] }));
}

/** Place a recipe on a day. False when there is no such recipe. */
export function addPlanEntry(db: Database, day: Weekday, recipeId: number): boolean {
  return (
    db
      .query("INSERT INTO plan_entries (day, recipe_id, created_at) SELECT ?, id, ? FROM recipes WHERE id = ?")
      .run(day, new Date().toISOString(), recipeId).changes > 0
  );
}

/** False when there was no such entry. */
export function deletePlanEntry(db: Database, id: number): boolean {
  return db.query("DELETE FROM plan_entries WHERE id = ?").run(id).changes > 0;
}

/** The week, always all seven days in order, each with its planned recipes. */
export function listPlan(db: Database): PlanDay[] {
  const rows = db
    .query(
      `SELECT p.id, p.day, p.recipe_id AS recipeId, r.name AS recipeName
       FROM plan_entries p JOIN recipes r ON r.id = p.recipe_id ORDER BY p.id`,
    )
    .all() as { id: number; day: string; recipeId: number; recipeName: string }[];
  return WEEKDAYS.map((day) => ({
    day,
    entries: rows.filter((r) => r.day === day).map(({ id, recipeId, recipeName }) => ({ id, recipeId, recipeName })),
  }));
}

/** Every ingredient line of every planned recipe, once per plan entry. */
export function plannedIngredientLines(db: Database): IngredientLine[] {
  return db
    .query(
      `SELECT i.name, i.quantity, i.unit
       FROM plan_entries p JOIN ingredients i ON i.recipe_id = p.recipe_id
       ORDER BY p.id, i.position`,
    )
    .all() as IngredientLine[];
}

/** Mark something as at home. False when the same name and unit was already marked. */
export function markHave(db: Database, mark: PantryMark): boolean {
  return (
    db
      .query("INSERT OR IGNORE INTO pantry_items (key, name, unit, created_at) VALUES (?, ?, ?, ?)")
      .run(matchKey(mark.name, mark.unit), mark.name, mark.unit, new Date().toISOString()).changes > 0
  );
}

/** Take a mark away, which puts its lines back on the list. False when there was none. */
export function undoHave(db: Database, id: number): boolean {
  return db.query("DELETE FROM pantry_items WHERE id = ?").run(id).changes > 0;
}

export function listPantry(db: Database): PantryItem[] {
  return db.query("SELECT id, name, unit FROM pantry_items ORDER BY name COLLATE NOCASE, id").all() as PantryItem[];
}
