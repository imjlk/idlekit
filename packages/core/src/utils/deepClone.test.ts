import { expect, test } from "bun:test";
import { deepClonePreservingPrototype } from "./deepClone";

test("cloned dates and regular expressions keep their identity as collection keys", () => {
  class CompletionDate extends Date {}
  const date = new CompletionDate(1000);
  const rule = /login/g;
  rule.lastIndex = 2;
  const credits = new Map<Date | RegExp, number>([[date, 3], [rule, 5]]);
  const state = { credits, date, rule, keys: new Set(credits.keys()) };
  const copy = deepClonePreservingPrototype(state);

  expect(copy.credits.get(copy.date)).toBe(3);
  expect(copy.credits.get(copy.rule)).toBe(5);
  expect(copy.keys.has(copy.date)).toBe(true);
  expect(copy.keys.has(copy.rule)).toBe(true);
  expect(copy.date).toBeInstanceOf(CompletionDate);
  expect(copy.rule.lastIndex).toBe(2);
  copy.date.setTime(2000);
  copy.rule.lastIndex = 0;
  expect(date.getTime()).toBe(1000);
  expect(rule.lastIndex).toBe(2);
});

test("cloned arrays preserve empty slots, descriptors and cycles", () => {
  const slots = new Array<unknown>(4);
  slots[1] = slots;
  Object.defineProperty(slots, 2, { value: undefined, enumerable: false });
  const copy = deepClonePreservingPrototype(slots);

  expect(copy.length).toBe(4);
  expect(0 in copy).toBe(false);
  expect(3 in copy).toBe(false);
  expect(copy[1]).toBe(copy);
  expect(Object.getOwnPropertyDescriptor(copy, 2)).toEqual(Object.getOwnPropertyDescriptor(slots, 2));
  expect(Object.keys(copy)).toEqual(["1"]);
});
