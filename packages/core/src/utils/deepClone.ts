type CloneMap = WeakMap<object, object>;

/**
 * A method under this symbol returns a clone of its object. `deepClonePreservingPrototype`
 * calls it instead of copying own properties, so a class with `#private` fields (which
 * reflection cannot copy) can still be cloned. `clone` clones nested values within the same
 * graph, keeping shared references shared; a Map it returns gets its entries when the outer
 * clone finishes. A hook whose fields can lead back to its own object allocates the copy,
 * passes it to `register`, and only then calls `clone`, so the cycle resolves to that copy.
 */
export const DEEP_CLONE: unique symbol = Symbol.for("idlekit.deepClone");

export type DeepCloneable = {
  [DEEP_CLONE](clone: <V>(value: V) => V, register: <C extends object>(copy: C) => C): unknown;
};

type PendingMap = Readonly<{ out: Map<unknown, unknown>; entries: readonly (readonly [unknown, unknown])[] }>;

type CloneContext = { seen: CloneMap; pendingMaps: PendingMap[]; hooksRunning: WeakSet<object> };

// Intrinsic accessors and mutators: an own property on the source or the copy cannot shadow them.
const mapEntries = Map.prototype.entries;
const mapSet = Map.prototype.set;
const setValues = Set.prototype.values;
const setAdd = Set.prototype.add;
const bufferSlice = ArrayBuffer.prototype.slice;
const typedArrayPrototype = Object.getPrototypeOf(Uint8Array.prototype) as object;
const intrinsicGetter = (target: object, key: PropertyKey) => Object.getOwnPropertyDescriptor(target, key)!.get! as (this: unknown) => unknown;
const typedArrayName = intrinsicGetter(typedArrayPrototype, Symbol.toStringTag) as (this: unknown) => string | undefined;
const typedArrayBuffer = intrinsicGetter(typedArrayPrototype, "buffer") as (this: unknown) => ArrayBuffer;
const typedArrayByteOffset = intrinsicGetter(typedArrayPrototype, "byteOffset") as (this: unknown) => number;
const typedArrayLength = intrinsicGetter(typedArrayPrototype, "length") as (this: unknown) => number;
const dataViewBuffer = intrinsicGetter(DataView.prototype, "buffer") as (this: unknown) => ArrayBuffer;
const dataViewByteOffset = intrinsicGetter(DataView.prototype, "byteOffset") as (this: unknown) => number;
const dataViewByteLength = intrinsicGetter(DataView.prototype, "byteLength") as (this: unknown) => number;

type TypedArrayConstructor = new (buffer: ArrayBuffer, byteOffset: number, length: number) => object;
const TYPED_ARRAYS: ReadonlyMap<string, TypedArrayConstructor> = new Map(
  [
    Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array, Int32Array, Uint32Array,
    Float32Array, Float64Array, BigInt64Array, BigUint64Array,
    (globalThis as { Float16Array?: TypedArrayConstructor }).Float16Array,
  ].flatMap((constructor) => (constructor ? [[constructor.name, constructor as TypedArrayConstructor] as const] : [])),
);

/**
 * Deep clone that preserves object prototypes and property descriptors.
 * - Supports: primitives, arrays, plain/custom objects, Date, Map, Set, RegExp,
 *   ArrayBuffer, typed arrays (including subclasses) and DataView; views of one buffer
 *   share its copy.
 * - Map keys are identities: a key object that the cloned graph also reaches as a value
 *   becomes that value's clone; any other key keeps its identity, so `copy.get(externalKey)`
 *   still finds the entry. Such a key object is shared with the source, not copied.
 *   Map values are cloned deeply.
 * - Set members are values and are cloned deeply, so a write through a copied member
 *   never reaches the source. Membership tests on the copy use the copied members.
 * - `#private` fields cannot be read by reflection. A class that has them implements
 *   `[DEEP_CLONE]`; without it the copy lacks the fields and its methods throw.
 * - Functions, WeakMap, WeakSet, Promise and SharedArrayBuffer are returned as-is.
 * - Cycles are supported via WeakMap.
 */
export function deepClonePreservingPrototype<T>(input: T): T {
  const context: CloneContext = { seen: new WeakMap(), pendingMaps: [], hooksRunning: new WeakSet() };
  const out = cloneAny(input, context);
  // Keys resolve after the whole graph is cloned, so a key reached later as a value maps to its clone.
  const key = (value: unknown) => (value !== null && typeof value === "object" ? context.seen.get(value) ?? value : value);
  for (const { out: map, entries } of context.pendingMaps) {
    for (const [entryKey, value] of entries) mapSet.call(map, key(entryKey), value);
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

/** The intrinsic typed-array kind of a view, or undefined for a DataView. */
function typedArrayKind(value: ArrayBufferView): string | undefined {
  return typedArrayName.call(value);
}

function cloneView(value: ArrayBufferView, context: CloneContext): object {
  const kind = typedArrayKind(value);
  if (kind === undefined) {
    const buffer = cloneAny(dataViewBuffer.call(value), context);
    return new DataView(buffer, dataViewByteOffset.call(value), dataViewByteLength.call(value));
  }
  const buffer = cloneAny(typedArrayBuffer.call(value), context);
  // The intrinsic constructor views the copied buffer; a subclass prototype is restored afterwards.
  const Intrinsic = TYPED_ARRAYS.get(kind);
  if (!Intrinsic) throw new TypeError(`Cannot clone typed array kind ${kind}`);
  return new Intrinsic(buffer, typedArrayByteOffset.call(value), typedArrayLength.call(value));
}

function emptyClone(value: object, context: CloneContext): object {
  if (Array.isArray(value)) return [];
  if (value instanceof Date) return new Date(value.getTime());
  if (value instanceof RegExp) return new RegExp(value.source, value.flags);
  if (value instanceof Map) return new Map();
  if (value instanceof Set) return new Set();
  if (value instanceof ArrayBuffer) return bufferSlice.call(value, 0);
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
  // Cloning a view's buffer can reach the view again (an expando back-reference); keep that copy.
  const reached = seen.get(value);
  if (reached) return reached as T;
  seen.set(value, out);
  if (value instanceof Map) {
    const entries = [...(mapEntries.call(value) as MapIterator<[unknown, unknown]>)].map(([key, entry]) => [key, cloneAny(entry, context)] as const);
    context.pendingMaps.push({ out: out as Map<unknown, unknown>, entries });
  } else if (value instanceof Set) {
    for (const member of setValues.call(value) as SetIterator<unknown>) setAdd.call(out, cloneAny(member, context));
  }

  const prototype = Object.getPrototypeOf(value);
  if (Object.getPrototypeOf(out) !== prototype) Object.setPrototypeOf(out, prototype);
  // A typed array's elements live in its buffer copy, not in own properties.
  const typedArray = ArrayBuffer.isView(value) && typedArrayKind(value) !== undefined;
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
