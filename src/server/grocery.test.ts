import { expect, test } from "bun:test";
import { buildGroceryList, type GroceryLine, type IngredientLine } from "./grocery";

const l = (name: string, quantity: number | null, unit: string | null): IngredientLine => ({ name, quantity, unit });

const rice = [l("rice", 200, "g"), l("onion", 1, null), l("salt", null, null)];

const cases: [string, IngredientLine[], GroceryLine[]][] = [
  ["empty input gives an empty list", [], []],
  ["same name and unit are summed", [l("rice", 200, "g"), l("rice", 300, "g")], [l("rice", 500, "g")]],
  ["name case and surrounding spaces are ignored", [l(" Rice", 200, "g"), l("rice ", 300, "g")], [l("Rice", 500, "g")]],
  ["unit case and surrounding spaces are ignored", [l("rice", 200, "G"), l("rice", 300, "g ")], [l("rice", 500, "G")]],
  ["a different unit stays its own line", [l("rice", 200, "g"), l("rice", 1, "cup")], [l("rice", 1, "cup"), l("rice", 200, "g")]],
  ["no unit next to a unit stays its own line", [l("egg", 2, null), l("egg", 100, "g")], [l("egg", 2, null), l("egg", 100, "g")]],
  ["an empty unit counts as no unit", [l("egg", 2, " "), l("egg", 1, null)], [l("egg", 3, null)]],
  ["no quantity beside a quantified line keeps both", [l("salt", null, "g"), l("salt", 5, "g")], [l("salt", 5, "g"), l("salt", null, "g")]],
  ["identical quantity-less lines collapse to one", [l("salt", null, null), l("Salt", null, null)], [l("salt", null, null)]],
  ["decimal sums are rounded", [l("milk", 0.1, "l"), l("milk", 0.2, "l")], [l("milk", 0.3, "l")]],
  ["the same recipe twice doubles it", [...rice, ...rice], [l("onion", 2, null), l("rice", 400, "g"), l("salt", null, null)]],
  ["the display name comes from the first line", [l("Basmati Rice", 1, "cup"), l("basmati rice", 1, "cup")], [l("Basmati Rice", 2, "cup")]],
  ["a name sorts before a longer name it starts", [l("rice vinegar", 1, "tbsp"), l("rice", 1, "cup")], [l("rice", 1, "cup"), l("rice vinegar", 1, "tbsp")]],
];

test.each(cases)("%s", (_label, input, expected) => {
  expect(buildGroceryList(input)).toEqual(expected);
});
