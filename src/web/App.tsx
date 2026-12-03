import { useEffect, useRef, useState, type FormEvent } from "react";
import "./App.css";
import type { Board } from "../server/app";
import type { GroceryLine } from "../server/grocery";
import * as api from "./api";
import { parseQuantity } from "./quantity";

type DraftLine = { key: number; name: string; quantity: string; unit: string };

const formatLine = (l: GroceryLine) => [l.quantity, l.unit, l.name].filter((p) => p !== null).join(" ");

// The time an open session started, with its date when that was not today, so an old one stands out.
function formatSince(iso: string): string {
  const at = new Date(iso);
  const time = { hour: "2-digit", minute: "2-digit" } as const;
  return at.toDateString() === new Date().toDateString()
    ? at.toLocaleTimeString([], time)
    : at.toLocaleString([], { weekday: "short", day: "numeric", month: "short", ...time });
}

// The one screen: recipes, the week, and the grocery list built from them.
export function App() {
  const [board, setBoard] = useState<Board | null>(null);
  const [error, setError] = useState("");
  const nextKey = useRef(1);
  const blankLine = (): DraftLine => ({ key: nextKey.current++, name: "", quantity: "", unit: "" });
  const [recipeName, setRecipeName] = useState("");
  const [lines, setLines] = useState<DraftLine[]>(() => [blankLine()]);
  const [picked, setPicked] = useState<Record<string, string>>({});

  // Every request ends by showing what the server answered, or its error; typed values stay.
  async function run(request: () => Promise<Board>): Promise<boolean> {
    try {
      setBoard(await request());
      setError("");
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return false;
    }
  }

  useEffect(() => {
    void run(api.loadBoard);
  }, []);

  const setLine = (key: number, change: Partial<DraftLine>) =>
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...change } : l)));

  function removeLine(line: DraftLine) {
    const typed = line.name.trim() || line.quantity.trim() || line.unit.trim();
    if (typed && !window.confirm(`Remove the ingredient row "${line.name.trim() || "(unnamed)"}"?`)) return;
    setLines((ls) => ls.filter((l) => l.key !== line.key));
  }

  async function saveRecipe(e: FormEvent) {
    e.preventDefault();
    // Parsing inside the request means a quantity that can't be read shows as the error, form kept.
    const save = async () => {
      const ingredients = lines
        .filter((l) => l.name.trim() || l.quantity.trim() || l.unit.trim())
        .map((l) => ({ name: l.name, quantity: parseQuantity(l.quantity), unit: l.unit || null }));
      return api.addRecipe(recipeName, ingredients);
    };
    if (await run(save)) {
      setRecipeName("");
      setLines([blankLine()]);
    }
  }

  function removeRecipe(id: number, name: string) {
    const planned = board?.plan.reduce((n, d) => n + d.entries.filter((e) => e.recipeId === id).length, 0) ?? 0;
    const also = planned > 0 ? ` It is also taken off ${planned} planned ${planned === 1 ? "day" : "days"}.` : "";
    if (window.confirm(`Remove recipe "${name}"?${also}`)) void run(() => api.deleteRecipe(id));
  }

  function removePlanEntry(id: number, recipeName: string, day: string) {
    if (window.confirm(`Take "${recipeName}" off ${day}?`)) void run(() => api.deletePlanEntry(id));
  }

  function undoHave(id: number, name: string) {
    if (window.confirm(`Put "${name}" back on the list?`)) void run(() => api.undoHave(id));
  }

  // The recipe a day's picker shows: the one picked there if it still exists, else the first.
  const chosen = (day: string): string => {
    const ids = board?.recipes.map((r) => String(r.id)) ?? [];
    return ids.find((id) => id === picked[day]) ?? ids[0] ?? "";
  };

  function plan(day: string) {
    const recipeId = Number(chosen(day));
    if (recipeId) void run(() => api.addPlanEntry(day, recipeId));
  }

  return (
    <main>
      <h1>Pantry Pilot</h1>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {!board ? (
        !error && <p>Loading…</p>
      ) : (
        <>
          <section aria-labelledby="planning">
            <h2 id="planning">Planning</h2>
            <div className="card">
              {board.planningSince !== null && <p className="muted">Planning since {formatSince(board.planningSince)}</p>}
              {/* Start stays available while a session is open: pressing it again replaces a forgotten start. */}
              <div className="actions">
                <button type="button" onClick={() => void run(api.startPlanning)}>
                  Start planning
                </button>
                {board.planningSince !== null && (
                  <button type="button" onClick={() => void run(api.finishPlanning)}>
                    List done
                  </button>
                )}
              </div>
            </div>
          </section>

          <section aria-labelledby="recipes">
            <h2 id="recipes">Recipes</h2>
            <form onSubmit={saveRecipe} className="card">
              <label className="field">
                Recipe name
                <input value={recipeName} onChange={(e) => setRecipeName(e.target.value)} />
              </label>
              {lines.map((l, i) => (
                <fieldset key={l.key} className="row">
                  <legend>Ingredient {i + 1}</legend>
                  <label className="grow">
                    Name
                    <input value={l.name} onChange={(e) => setLine(l.key, { name: e.target.value })} />
                  </label>
                  <label className="small">
                    Quantity
                    <input value={l.quantity} onChange={(e) => setLine(l.key, { quantity: e.target.value })} />
                  </label>
                  <label className="small">
                    Unit
                    <input value={l.unit} onChange={(e) => setLine(l.key, { unit: e.target.value })} />
                  </label>
                  <button type="button" onClick={() => removeLine(l)}>
                    Remove row
                  </button>
                </fieldset>
              ))}
              <div className="actions">
                <button type="button" onClick={() => setLines((ls) => [...ls, blankLine()])}>
                  Add ingredient
                </button>
                <button type="submit">Save recipe</button>
              </div>
            </form>
            {board.recipes.length === 0 ? (
              <p>No recipes yet.</p>
            ) : (
              <ul className="list">
                {board.recipes.map((r) => (
                  <li key={r.id} className="card">
                    <div className="head">
                      <strong>{r.name}</strong>
                      <button type="button" onClick={() => removeRecipe(r.id, r.name)}>
                        Remove
                      </button>
                    </div>
                    {r.ingredients.length > 0 && <p className="muted">{r.ingredients.map(formatLine).join(", ")}</p>}
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section aria-labelledby="week">
            <h2 id="week">This week</h2>
            <ul className="list">
              {board.plan.map(({ day, entries }) => (
                <li key={day} className="card">
                  <strong>{day}</strong>
                  {entries.length > 0 && (
                    <ul className="list">
                      {entries.map((e) => (
                        <li key={e.id} className="head">
                          <span>{e.recipeName}</span>
                          <button type="button" onClick={() => removePlanEntry(e.id, e.recipeName, day)}>
                            Remove
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  <div className="row">
                    <label className="grow">
                      Recipe for {day}
                      <select
                        value={chosen(day)}
                        onChange={(e) => setPicked((p) => ({ ...p, [day]: e.target.value }))}
                        disabled={board.recipes.length === 0}
                      >
                        {board.recipes.map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <button type="button" onClick={() => plan(day)} disabled={board.recipes.length === 0}>
                      Add
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </section>

          <section aria-labelledby="grocery">
            <h2 id="grocery">Grocery list</h2>
            {board.grocery.length > 0 ? (
              <ul className="card list">
                {board.grocery.map((l) => (
                  // Keyed on what the line is, so focus stays put when a line above it drops off.
                  <li key={`${l.name}|${l.unit}|${l.quantity === null}`} className="head">
                    <span>{formatLine(l)}</span>
                    <button type="button" aria-label={`Have it: ${formatLine(l)}`} onClick={() => void run(() => api.markHave(l.name, l.unit))}>
                      Have it
                    </button>
                  </li>
                ))}
              </ul>
            ) : board.plan.some((d) => d.entries.length > 0) ? (
              <p>You have everything on the list.</p>
            ) : (
              <p>Nothing planned yet.</p>
            )}
            {board.pantry.length > 0 && (
              <>
                <h3>Have it</h3>
                <ul className="card list">
                  {board.pantry.map((p) => {
                    const what = [p.unit, p.name].filter((s) => s !== null).join(" ");
                    return (
                      <li key={p.id} className="head">
                        <span>{what}</span>
                        <button type="button" aria-label={`Undo have it: ${what}`} onClick={() => undoHave(p.id, p.name)}>
                          Undo
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </>
            )}
          </section>
        </>
      )}
    </main>
  );
}
