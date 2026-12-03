// The grocery list rules. This is the only place that decides which ingredient lines combine.
// Pure: no database, no HTTP, no Bun APIs, so it is tested with plain table cases and the
// UI can import its types.

export type IngredientLine = { name: string; quantity: number | null; unit: string | null };
export type GroceryLine = { name: string; quantity: number | null; unit: string | null };

const norm = (s: string | null): string => (s ?? "").trim().toLowerCase();

/**
 * Combine ingredient lines into one grocery list. Pass one set of lines per planned
 * occurrence: a recipe planned on two days contributes its lines twice.
 *
 * - Same name and same unit (both lowercased and trimmed) with a quantity: one line, summed.
 * - A different unit, or no unit next to a unit, stays its own line. No conversion.
 * - A line with no quantity never merges into a quantified one, so it is never lost in a number.
 *   Identical quantity-less lines ("salt" twice) collapse into one: repeating it tells the
 *   shopper nothing more.
 */
export function buildGroceryList(lines: IngredientLine[]): GroceryLine[] {
  const byKey = new Map<string, GroceryLine>();
  for (const line of lines) {
    const name = line.name.trim();
    // The server never stores an empty name; this only keeps a blank line off the list.
    if (name === "") continue;
    const unit = line.unit?.trim() || null;
    const key = [norm(name), norm(unit), line.quantity === null ? "no quantity" : "a quantity"].join("\u0000");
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
