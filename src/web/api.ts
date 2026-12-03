// The UI's calls to the API. Each answers with the whole board, or throws with the server's message.
import type { Board } from "../server/app";
import type { IngredientLine } from "../server/grocery";

async function call(method: string, path: string, body?: unknown): Promise<Board> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      headers: body === undefined ? undefined : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Error("Could not reach the app. Is it still running?");
  }
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error(json?.error ?? `The app answered ${res.status}.`);
  return json as Board;
}

export const loadBoard = () => call("GET", "/api/board");
export const addRecipe = (name: string, ingredients: IngredientLine[]) => call("POST", "/api/recipes", { name, ingredients });
export const deleteRecipe = (id: number) => call("DELETE", `/api/recipes/${id}`);
export const addPlanEntry = (day: string, recipeId: number) => call("POST", "/api/plan", { day, recipeId });
export const deletePlanEntry = (id: number) => call("DELETE", `/api/plan/${id}`);
export const startPlanning = () => call("POST", "/api/planning/start");
export const finishPlanning = () => call("POST", "/api/planning/finish");
export const markHave = (name: string, unit: string | null) => call("POST", "/api/pantry", { name, unit });
export const undoHave = (id: number) => call("DELETE", `/api/pantry/${id}`);
