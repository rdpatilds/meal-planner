// The grocery list rules. This is the only place that decides which ingredient lines combine
// and which the pantry takes off the list.
// Pure: no database, no HTTP, no Bun APIs, so it is tested with plain table cases and the
// UI can import its types.

export type IngredientLine = { name: string; quantity: number | null; unit: string | null };
export type GroceryLine = { name: string; quantity: number | null; unit: string | null };
/** Something the owner has at home. In Phase 1 just a name and the unit from the list line. */
export type PantryMark = { name: string; unit: string | null };

const norm = (s: string | null): string => (s ?? "").trim().toLowerCase();

/** The matching key: name and unit, each lowercased and trimmed. Lines and pantry marks match on it. */
export function matchKey(name: string, unit: string | null): string {
  return norm(name) + "\u0000" + norm(unit);
}

/**
 * Combine ingredient lines into one grocery list, leaving out what the pantry says is at home.
 * Pass one set of lines per planned occurrence: a recipe planned on two days contributes its
 * lines twice.
 *
 * - Same name and same unit (both lowercased and trimmed) with a quantity: one line, summed.
 * - A different unit, or no unit next to a unit, stays its own line. No conversion.
 * - A line with no quantity never merges into a quantified one, so it is never lost in a number.
 *   Identical quantity-less lines ("salt" twice) collapse into one: repeating it tells the
 *   shopper nothing more.
 * - A pantry mark removes every line with the same name and unit, with or without a quantity.
 *   A different unit, or no unit next to a unit, stays on the list.
 */
export function buildGroceryList(lines: IngredientLine[], pantry: PantryMark[] = []): GroceryLine[] {
  const have = new Set(pantry.map((p) => matchKey(p.name, p.unit)));
  const byKey = new Map<string, GroceryLine>();
  for (const line of lines) {
    const name = line.name.trim();
    const unit = line.unit?.trim() || null;
    const match = matchKey(name, unit);
    if (have.has(match)) continue;
    const key = match + "\u0000" + (line.quantity === null ? "no quantity" : "a quantity");
    const seen = byKey.get(key);
    if (!seen) byKey.set(key, { name, quantity: line.quantity, unit });
    else if (seen.quantity !== null && line.quantity !== null) {
      seen.quantity = Math.round((seen.quantity + line.quantity) * 1000) / 1000;
    }
  }
  // Deterministic order: by name, then unit (no unit first), then quantified before quantity-less.
  // The map key already sorts that way, since "\u0000" sorts before any typed character.
  return [...byKey.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, line]) => line);
}
