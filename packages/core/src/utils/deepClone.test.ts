import { expect, test } from "bun:test";
import { DEEP_CLONE, deepClonePreservingPrototype } from "./deepClone";

test("map keys and set members owned outside the cloned graph keep their identity", () => {
  const sword = { id: "sword" };
  const shield = { id: "shield" };
  const state = { owned: new Map([[sword, 2], [shield, 1]]), unlocked: new Set([sword]), inventory: { slot: { item: 1 } } };
  const copy = deepClonePreservingPrototype(state);

  expect(copy.owned.get(sword)).toBe(2);
  expect(copy.owned.get(shield)).toBe(1);
  expect(copy.unlocked.has(sword)).toBe(true);
  expect([...copy.owned.keys()]).toEqual([sword, shield]);
  copy.owned.set(sword, 5);
  expect(state.owned.get(sword)).toBe(2);
  expect(copy.inventory.slot).not.toBe(state.inventory.slot);
  // A key that is also a value in the graph is the clone, so the copy stays self-consistent.
  const shared = { level: 1 };
  const nested = deepClonePreservingPrototype({ current: shared, history: new Map([[shared, "t0"]]) });
  expect(nested.current).not.toBe(shared);
  expect(nested.history.get(nested.current)).toBe("t0");
  // A map value is still cloned deeply.
  const values = deepClonePreservingPrototype({ byId: new Map([["a", { hp: 3 }]]) });
  expect(values.byId.get("a")).toEqual({ hp: 3 });
});

test("typed arrays, data views and array buffers are copied with their contents", () => {
  const buffer = new ArrayBuffer(8);
  const bytes = new Uint8Array(buffer, 2, 4);
  bytes.set([1, 2, 3, 4]);
  const view = new DataView(buffer);
  const floats = Float64Array.from([1.5, 2.5]);
  const state = { bytes, view, floats, buffer };
  const copy = deepClonePreservingPrototype(state);

  expect(copy.bytes).toBeInstanceOf(Uint8Array);
  expect([...copy.bytes]).toEqual([1, 2, 3, 4]);
  expect(copy.bytes.byteOffset).toBe(2);
  expect([...copy.floats]).toEqual([1.5, 2.5]);
  expect(copy.view.getUint8(3)).toBe(2);
  // Views of one buffer still share one copied buffer.
  expect(copy.bytes.buffer).toBe(copy.buffer);
  expect(copy.view.buffer).toBe(copy.buffer);
  copy.bytes[0] = 9;
  copy.floats[0] = 7;
  expect(bytes[0]).toBe(1);
  expect(floats[0]).toBe(1.5);
  expect(copy.view.getUint8(2)).toBe(9);
});

test("classes with private fields clone through the DEEP_CLONE hook", () => {
  class Counter {
    #count: number;
    constructor(count: number) { this.#count = count; }
    increment(): number { return ++this.#count; }
    get count(): number { return this.#count; }
    [DEEP_CLONE](): Counter { return new Counter(this.#count); }
  }
  const counter = new Counter(1);
  const copy = deepClonePreservingPrototype({ counter, again: counter });
  expect(copy.counter).toBeInstanceOf(Counter);
  expect(copy.counter).not.toBe(counter);
  expect(copy.again).toBe(copy.counter);
  expect(copy.counter.increment()).toBe(2);
  expect(counter.count).toBe(1);
});

test("a DEEP_CLONE hook registers its copy before cloning references back to itself", () => {
  class Link {
    #id: string;
    next: Link | null = null;
    constructor(id: string) { this.#id = id; }
    get id(): string { return this.#id; }
    [DEEP_CLONE](clone: <V>(value: V) => V, register: <C extends object>(copy: C) => C): Link {
      const out = register(new Link(this.#id));
      out.next = clone(this.next);
      return out;
    }
  }
  const loop = new Link("a");
  loop.next = loop;
  const pair = new Link("b");
  pair.next = new Link("c");
  pair.next.next = pair;
  const copy = deepClonePreservingPrototype({ loop, pair });
  expect(copy.loop).not.toBe(loop);
  expect(copy.loop.next).toBe(copy.loop);
  expect(copy.loop.id).toBe("a");
  expect(copy.pair.next!.next).toBe(copy.pair);
  expect(copy.pair.next!.id).toBe("c");

  // A hook that recurses into itself without registering gets a clear error, not a stack overflow.
  class Unregistered {
    self: Unregistered = this;
    [DEEP_CLONE](clone: <V>(value: V) => V): Unregistered {
      const out = new Unregistered();
      out.self = clone(this.self);
      return out;
    }
  }
  expect(() => deepClonePreservingPrototype(new Unregistered())).toThrow("register");
});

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
