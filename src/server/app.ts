import { Hono, type Context } from "hono";
import type { Database } from "bun:sqlite";
import {
  addPlanEntry,
  addRecipe,
  deletePlanEntry,
  deleteRecipe,
  listEvents,
  listPantry,
  listPlan,
  listRecipes,
  markHave,
  plannedIngredientLines,
  recordEvent,
  undoHave,
  WEEKDAYS,
  type EventType,
  type PantryItem,
  type PlanDay,
  type Recipe,
  type Weekday,
} from "./db";
import { buildGroceryList, type GroceryLine, type IngredientLine, type PantryMark } from "./grocery";
import { planningSessions } from "./stats";

/**
 * Everything the screen shows. Every write answers with it, so the UI only ever shows the server's state.
 * `planningSince` is when the open planning session started, or null when none is open.
 */
export type Board = { recipes: Recipe[]; plan: PlanDay[]; grocery: GroceryLine[]; pantry: PantryItem[]; planningSince: string | null };

function board(db: Database): Board {
  const pantry = listPantry(db);
  return {
    recipes: listRecipes(db),
    plan: listPlan(db),
    grocery: buildGroceryList(plannedIngredientLines(db), pantry),
    pantry,
    planningSince: planningSessions(listEvents(db)).openSince?.toISOString() ?? null,
  };
}

// The user's data is already saved when this runs, so a failed event write is logged, not reported:
// answering with an error would make a retry look necessary.
function recordAfterSave(db: Database, type: EventType): void {
  try {
    recordEvent(db, type);
  } catch (err) {
    console.error(`Could not record the ${type} event:`, err);
  }
}

class BadRequest extends Error {}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

function requiredName(v: unknown, what: string): string {
  const name = typeof v === "string" ? v.trim() : "";
  if (name === "") throw new BadRequest(`${what} needs a name.`);
  return name;
}

function parseRecipe(body: unknown): { name: string; ingredients: IngredientLine[] } {
  if (!isObject(body)) throw new BadRequest("Send a recipe.");
  const name = requiredName(body.name, "The recipe");
  if (!Array.isArray(body.ingredients)) throw new BadRequest("Send the ingredients as a list.");
  const ingredients = body.ingredients.map((line: unknown, i): IngredientLine => {
    if (!isObject(line)) throw new BadRequest(`Ingredient ${i + 1} is not an ingredient.`);
    const lineName = requiredName(line.name, `Ingredient ${i + 1}`);
    const { quantity, unit } = line;
    if (quantity !== null && !(typeof quantity === "number" && Number.isFinite(quantity) && quantity > 0)) {
      throw new BadRequest(`The quantity of ${lineName} must be a number above 0, or left empty.`);
    }
    if (unit !== null && typeof unit !== "string") throw new BadRequest(`The unit of ${lineName} must be text.`);
    return { name: lineName, quantity, unit: unit?.trim() || null };
  });
  return { name, ingredients };
}

function parsePlanEntry(body: unknown): { day: Weekday; recipeId: number } {
  if (!isObject(body)) throw new BadRequest("Send a plan entry.");
  const day = WEEKDAYS.find((d) => d === body.day);
  if (!day) throw new BadRequest(`The day must be one of ${WEEKDAYS.join(", ")}.`);
  if (!Number.isInteger(body.recipeId)) throw new BadRequest("Pick a recipe.");
  return { day, recipeId: body.recipeId as number };
}

function parseMark(body: unknown): PantryMark {
  if (!isObject(body)) throw new BadRequest("Send the item you have.");
  const name = requiredName(body.name, "The item");
  const { unit } = body;
  if (unit !== null && typeof unit !== "string") throw new BadRequest(`The unit of ${name} must be text.`);
  return { name, unit: unit?.trim() || null };
}

async function jsonBody(c: Context): Promise<unknown> {
  try {
    return await c.req.json();
  } catch {
    throw new BadRequest("The request body is not JSON.");
  }
}

const notFound = (c: Context, what: string) => c.json({ error: `That ${what} no longer exists.` }, 404);

// The API. Every route the UI calls lives under /api. /health answers once the app can serve.
export function createApp(db: Database): Hono {
  const app = new Hono();
  app.onError((err, c) => {
    if (err instanceof BadRequest) return c.json({ error: err.message }, 400);
    console.error(err);
    return c.json({ error: "Something went wrong on the server." }, 500);
  });

  app.get("/health", (c) => c.text("ok"));

  app.get("/api/board", (c) => c.json(board(db)));
  app.post("/api/recipes", async (c) => {
    addRecipe(db, parseRecipe(await jsonBody(c)));
    return c.json(board(db), 201);
  });
  app.delete("/api/recipes/:id", (c) => {
    if (!deleteRecipe(db, Number(c.req.param("id")))) return notFound(c, "recipe");
    return c.json(board(db));
  });
  app.post("/api/plan", async (c) => {
    const { day, recipeId } = parsePlanEntry(await jsonBody(c));
    if (!addPlanEntry(db, day, recipeId)) return notFound(c, "recipe");
    return c.json(board(db), 201);
  });
  app.delete("/api/plan/:id", (c) => {
    if (!deletePlanEntry(db, Number(c.req.param("id")))) return notFound(c, "plan entry");
    return c.json(board(db));
  });
  app.post("/api/pantry", async (c) => {
    if (markHave(db, parseMark(await jsonBody(c)))) recordAfterSave(db, "pantry_updated");
    return c.json(board(db), 201);
  });
  app.delete("/api/pantry/:id", (c) => {
    if (!undoHave(db, Number(c.req.param("id")))) return notFound(c, "pantry item");
    recordAfterSave(db, "pantry_updated");
    return c.json(board(db));
  });
  // A planning session is its events: here they are the user's data, not a follow-up write.
  app.post("/api/planning/start", (c) => {
    recordEvent(db, "planning_started");
    return c.json(board(db), 201);
  });
  app.post("/api/planning/finish", (c) => {
    if (!planningSessions(listEvents(db)).openSince) throw new BadRequest("Press Start planning first.");
    recordEvent(db, "planning_finished");
    return c.json(board(db), 201);
  });
  return app;
}
