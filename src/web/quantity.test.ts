import { expect, test } from "bun:test";
import { parseQuantity } from "./quantity";

test.each([
  ["", null],
  ["  ", null],
  ["2", 2],
  [" 1.5 ", 1.5],
  ["1,5", 1.5],
  [".5", 0.5],
  ["1/2", 0.5],
  ["1 1/2", 1.5],
  ["0", 0], // read as typed; the server answers that a quantity must be above 0
])("reads %p as %p", (text, expected) => {
  expect(parseQuantity(text)).toBe(expected);
});

test.each(["abc", "1/0", "1.2.3", "1,000.5", "-1", "2 cups", "1/"])("refuses %p with a message", (text) => {
  expect(() => parseQuantity(text)).toThrow(`Can't read the quantity "${text}"`);
});
