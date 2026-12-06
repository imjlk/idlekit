type CloneMap = WeakMap<object, object>;

/**
 * A method under this symbol returns a clone of its object. `deepClonePreservingPrototype`
 * calls it instead of copying own properties, so a class with `#private` fields (which
 * reflection cannot copy) can still be cloned. `clone` clones nested values within the same
 * graph, keeping shared references shared; a Map or Set it returns is filled when the outer
 * clone finishes. A hook whose fields can lead back to its own object allocates the copy,
 * passes it to `register`, and only then calls `clone`, so the cycle resolves to that copy.
 */
export const DEEP_CLONE: unique symbol = Symbol.for("idlekit.deepClone");

export type DeepCloneable = {
  [DEEP_CLONE](clone: <V>(value: V) => V, register: <C extends object>(copy: C) => C): unknown;
};

type PendingCollection =
  | Readonly<{ kind: "map"; out: Map<unknown, unknown>; entries: readonly (readonly [unknown, unknown])[] }>
  | Readonly<{ kind: "set"; out: Set<unknown>; members: readonly unknown[] }>;

type CloneContext = { seen: CloneMap; pending: PendingCollection[]; hooksRunning: WeakSet<object> };

/**
 * Deep clone that preserves object prototypes and property descriptors.
 * - Supports: primitives, arrays, plain/custom objects, Date, Map, Set, RegExp,
 *   ArrayBuffer, typed arrays and DataView (views of one buffer share its copy).
 * - Map keys and Set members are identities: a key object that the cloned graph also
 *   reaches as a value becomes that value's clone; any other key keeps its identity, so
 *   `copy.get(externalKey)` still finds the entry. Map values are cloned deeply.
 * - `#private` fields cannot be read by reflection. A class that has them implements
 *   `[DEEP_CLONE]`; without it the copy lacks the fields and its methods throw.
 * - Functions, WeakMap, WeakSet, Promise and SharedArrayBuffer are returned as-is.
 * - Cycles are supported via WeakMap.
 */
export function deepClonePreservingPrototype<T>(input: T): T {
  const context: CloneContext = { seen: new WeakMap(), pending: [], hooksRunning: new WeakSet() };
  const out = cloneAny(input, context);
  // Keys resolve after the whole graph is cloned, so a key reached later as a value maps to its clone.
  const key = (value: unknown) => (value !== null && typeof value === "object" ? context.seen.get(value) ?? value : value);
  for (const collection of context.pending) {
    if (collection.kind === "map") for (const [entryKey, value] of collection.entries) collection.out.set(key(entryKey), value);
    else for (const member of collection.members) collection.out.add(key(member));
  }
  return out;
}

function isIdentityOnly(value: object): boolean {
  return value instanceof WeakMap || value instanceof WeakSet || value instanceof Promise
    || (typeof SharedArrayBuffer !== "undefined" && value instanceof SharedArrayBuffer);
}

function hasCloneHook(value: object): value is DeepCloneable {
  return typeof (value as Partial<DeepCloneable>)[DEEP_CLONE] === "function";
}

function cloneView(value: ArrayBufferView, context: CloneContext): object {
  const buffer = cloneAny(value.buffer, context) as ArrayBuffer;
  if (value instanceof DataView) return new DataView(buffer, value.byteOffset, value.byteLength);
  const typed = value as unknown as { constructor: new (buffer: ArrayBuffer, offset: number, length: number) => object; length: number };
  return new typed.constructor(buffer, value.byteOffset, typed.length);
}

function emptyClone(value: object, context: CloneContext): object {
  if (Array.isArray(value)) return [];
  if (value instanceof Date) return new Date(value.getTime());
  if (value instanceof RegExp) return new RegExp(value.source, value.flags);
  if (value instanceof Map) return new Map();
  if (value instanceof Set) return new Set();
  if (value instanceof ArrayBuffer) return value.slice(0);
  if (ArrayBuffer.isView(value)) return cloneView(value, context);
  return Object.create(Object.getPrototypeOf(value));
}

const INDEX_KEY = /^(?:0|[1-9]\d*)$/;

function cloneAny<T>(value: T, context: CloneContext): T {
  if (value === null || typeof value !== "object") return value;
  const { seen } = context;
  const cached = seen.get(value);
  if (cached) return cached as T;
  if (isIdentityOnly(value)) return value;
  if (hasCloneHook(value)) {
    if (context.hooksRunning.has(value)) {
      throw new TypeError("A DEEP_CLONE hook reached its own object before it called register(copy); register the copy before cloning fields that refer back to it");
    }
    context.hooksRunning.add(value);
    try {
      const register = <C extends object>(copy: C): C => { seen.set(value, copy); return copy; };
      const hooked = value[DEEP_CLONE](<V>(nested: V) => cloneAny(nested, context), register) as object;
      seen.set(value, hooked);
      return hooked as T;
    } finally {
      context.hooksRunning.delete(value);
    }
  }

  const out = emptyClone(value, context);
  seen.set(value, out);
  if (value instanceof Map) {
    const entries = [...value.entries()].map(([key, entry]) => [key, cloneAny(entry, context)] as const);
    context.pending.push({ kind: "map", out: out as Map<unknown, unknown>, entries });
  } else if (value instanceof Set) {
    context.pending.push({ kind: "set", out: out as Set<unknown>, members: [...value.values()] });
  }

  const prototype = Object.getPrototypeOf(value);
  if (Object.getPrototypeOf(out) !== prototype) Object.setPrototypeOf(out, prototype);
  // A typed array's elements live in its buffer copy, not in own properties.
  const typedArray = ArrayBuffer.isView(value) && !(value instanceof DataView);
  for (const key of Reflect.ownKeys(value)) {
    if (typedArray && typeof key === "string" && INDEX_KEY.test(key)) continue;
    const desc = Object.getOwnPropertyDescriptor(value, key);
    if (!desc) continue;
    if ("value" in desc) {
      desc.value = cloneAny(desc.value, context);
    }
    Object.defineProperty(out, key, desc);
  }

  return out as T;
}
