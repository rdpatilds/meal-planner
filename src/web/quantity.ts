/**
 * Read a typed quantity the way a recipe writes it: "2", "1.5", "1,5", "1/2" or "1 1/2".
 * Empty means no quantity. Anything else throws, so the owner sees what could not be read
 * instead of a different number being saved.
 */
export function parseQuantity(text: string): number | null {
  const t = text.trim().replace(",", ".");
  if (t === "") return null;
  const fraction = /^(?:(\d+)\s+)?(\d+)\/(\d+)$/.exec(t);
  const n = fraction
    ? Number(fraction[1] ?? 0) + Number(fraction[2]) / Number(fraction[3])
    : /^(\d+(\.\d*)?|\.\d+)$/.test(t)
      ? Number(t)
      : NaN;
  if (!Number.isFinite(n)) throw new Error(`Can't read the quantity "${text.trim()}". Write it like 2, 1.5, 1,5 or 1/2.`);
  return n;
}
