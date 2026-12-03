import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Database } from "bun:sqlite";
import { createApp, type Board } from "./app";
import { openDb, recordEvent } from "./db";

let dir: string;
let db: Database;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "app-test-"));
  db = openDb(join(dir, "app.db"));
});

afterEach(() => {
  db.close(); // close before deleting: Windows refuses to delete an open file
  rmSync(dir, { recursive: true, force: true });
});

test("health answers ok", async () => {
  const res = await createApp(db).request("/health");
  expect(res.status).toBe(200);
  expect(await res.text()).toBe("ok");
});

test("events are counted by type, with zeros for types not seen", async () => {
  expect(await (await createApp(db).request("/api/events/count")).json()).toEqual({ opened: 0, pantry_updated: 0 });
  recordEvent(db, "opened");
  recordEvent(db, "opened");
  expect(await (await createApp(db).request("/api/events/count")).json()).toEqual({ opened: 2, pantry_updated: 0 });
});

test("stats prints the same format with no database at all", () => {
  const empty = mkdtempSync(join(tmpdir(), "stats-test-"));
  try {
    const p = Bun.spawnSync(["bun", "scripts/stats.ts"], { env: { ...process.env, DATA_DIR: empty }, stdout: "pipe" });
    expect(p.stdout.toString().trim()).toBe("opened 0\npantry_updated 0");
  } finally {
    rmSync(empty, { recursive: true, force: true });
  }
});

async function send(method: string, path: string, body?: unknown): Promise<{ status: number; json: any }> {
  const res = await createApp(db).request(path, {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });
  return { status: res.status, json: await res.json() };
}

const line = (name: string, quantity: number | null, unit: string | null) => ({ name, quantity, unit });
const recipeId = (b: Board, name: string) => b.recipes.find((r) => r.name === name)!.id;
const day = (b: Board, d: string) => b.plan.find((p) => p.day === d)!;

async function plantwo(): Promise<Board> {
  await send("POST", "/api/recipes", { name: "Rice bowl", ingredients: [line("rice", 200, "g"), line("salt", null, null)] });
  const added = await send("POST", "/api/recipes", { name: "Fried rice", ingredients: [line(" Rice ", 300, "G")] });
  expect(added.status).toBe(201);
  await send("POST", "/api/plan", { day: "Monday", recipeId: recipeId(added.json, "Rice bowl") });
  const planned = await send("POST", "/api/plan", { day: "Wednesday", recipeId: recipeId(added.json, "Fried rice") });
  expect(planned.status).toBe(201);
  return planned.json;
}

test("two recipes on two days give one combined grocery list", async () => {
  await plantwo();
  const { status, json } = await send("GET", "/api/board");
  expect(status).toBe(200);
  expect(json.grocery).toEqual([line("rice", 500, "g"), line("salt", null, null)]);
  expect(json.plan.map((p: Board["plan"][number]) => p.day)).toEqual(["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]);
  expect(day(json, "Monday").entries.map((e) => e.recipeName)).toEqual(["Rice bowl"]);
  expect(day(json, "Wednesday").entries.map((e) => e.recipeName)).toEqual(["Fried rice"]);
});

test.each([
  ["an empty recipe name", "/api/recipes", { name: "  ", ingredients: [] }],
  ["an empty ingredient name", "/api/recipes", { name: "Soup", ingredients: [line(" ", 1, null)] }],
  ["a negative quantity", "/api/recipes", { name: "Soup", ingredients: [line("salt", -1, "g")] }],
  ["a quantity sent as text", "/api/recipes", { name: "Soup", ingredients: [{ name: "salt", quantity: "2", unit: null }] }],
  ["a day that is not a weekday", "/api/plan", { day: "Funday", recipeId: 1 }],
  ["a body that is not JSON", "/api/recipes", "not json"],
  ["an item with no name", "/api/pantry", { name: " ", unit: null }],
  ["a unit sent as a number", "/api/pantry", { name: "rice", unit: 5 }],
])("rejects %s with a message", async (_label, path, body) => {
  const { status, json } = await send("POST", path, body);
  expect(status).toBe(400);
  expect(typeof json.error).toBe("string");
  const after = (await send("GET", "/api/board")).json;
  expect(after.recipes).toEqual([]);
  expect(after.pantry).toEqual([]);
});

test("missing recipes and plan entries answer 404", async () => {
  expect((await send("POST", "/api/plan", { day: "Monday", recipeId: 999 })).status).toBe(404);
  expect((await send("DELETE", "/api/recipes/999")).status).toBe(404);
  expect((await send("DELETE", "/api/plan/999")).status).toBe(404);
  expect((await send("DELETE", "/api/pantry/999")).status).toBe(404);
});

test("removing a plan entry takes its lines off the list", async () => {
  const b = await plantwo();
  const { status, json } = await send("DELETE", `/api/plan/${day(b, "Wednesday").entries[0]!.id}`);
  expect(status).toBe(200);
  expect(json.grocery).toEqual([line("rice", 200, "g"), line("salt", null, null)]);
});

test("removing a recipe removes its plan entries and its grocery lines", async () => {
  const b = await plantwo();
  const { status, json } = await send("DELETE", `/api/recipes/${recipeId(b, "Rice bowl")}`);
  expect(status).toBe(200);
  expect(json.recipes.map((r: Board["recipes"][number]) => r.name)).toEqual(["Fried rice"]);
  expect(day(json, "Monday").entries).toEqual([]);
  expect(json.grocery).toEqual([line("Rice", 300, "G")]);
});

test("recipes, the plan and the pantry are still there after a restart", async () => {
  await plantwo();
  const before = (await send("POST", "/api/pantry", { name: "rice", unit: "g" })).json;
  expect(before.grocery).toEqual([line("salt", null, null)]);
  const path = db.filename;
  db.close();
  db = openDb(path); // reassigned so afterEach closes the reopened handle
  expect((await send("GET", "/api/board")).json).toEqual(before);
});

const pantryUpdates = async () => (await send("GET", "/api/events/count")).json.pantry_updated;

test("marking a line 'have it' takes it off the list in one request", async () => {
  await plantwo();
  const { status, json } = await send("POST", "/api/pantry", { name: "rice", unit: "g" });
  expect(status).toBe(201);
  expect(json.grocery).toEqual([line("salt", null, null)]);
  expect(json.pantry).toEqual([{ id: expect.any(Number), name: "rice", unit: "g" }]);
  expect(await pantryUpdates()).toBe(1);
});

test("marking one unit leaves the same ingredient in another unit on the list", async () => {
  await plantwo();
  const added = await send("POST", "/api/recipes", { name: "Pilaf", ingredients: [line("rice", 1, "cup")] });
  await send("POST", "/api/plan", { day: "Friday", recipeId: recipeId(added.json, "Pilaf") });
  const { json } = await send("POST", "/api/pantry", { name: "rice", unit: "g" });
  expect(json.grocery).toEqual([line("rice", 1, "cup"), line("salt", null, null)]);
});

test("marking the same line twice keeps one mark and records one update", async () => {
  await plantwo();
  await send("POST", "/api/pantry", { name: "rice", unit: "g" });
  const { status, json } = await send("POST", "/api/pantry", { name: " RICE ", unit: "G" });
  expect(status).toBe(201);
  expect(json.pantry).toHaveLength(1);
  expect(await pantryUpdates()).toBe(1);
});

test("undoing a mark puts the line back and records an update", async () => {
  await plantwo();
  const marked = (await send("POST", "/api/pantry", { name: "rice", unit: "g" })).json;
  const { status, json } = await send("DELETE", `/api/pantry/${marked.pantry[0].id}`);
  expect(status).toBe(200);
  expect(json.grocery).toEqual([line("rice", 500, "g"), line("salt", null, null)]);
  expect(json.pantry).toEqual([]);
  expect(await pantryUpdates()).toBe(2);
});

test("a mark is saved even when its event cannot be recorded", async () => {
  await plantwo();
  db.exec("DROP TABLE events");
  const { status, json } = await send("POST", "/api/pantry", { name: "rice", unit: "g" });
  expect(status).toBe(201);
  expect(json.pantry.map((p: Board["pantry"][number]) => p.name)).toEqual(["rice"]);
});
