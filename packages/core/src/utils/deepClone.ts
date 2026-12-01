type CloneMap = WeakMap<object, object>;

/**
 * Deep clone that preserves object prototypes and property descriptors.
 * - Supports: primitives, arrays, plain/custom objects, Date, Map, Set, RegExp.
 * - Functions are returned as-is.
 * - Cycles are supported via WeakMap.
 */
export function deepClonePreservingPrototype<T>(input: T): T {
  const seen: CloneMap = new WeakMap();
  return cloneAny(input, seen);
}

function emptyClone(value: object): object {
  if (Array.isArray(value)) return [];
  if (value instanceof Date) return new Date(value.getTime());
  if (value instanceof RegExp) return new RegExp(value.source, value.flags);
  if (value instanceof Map) return new Map();
  if (value instanceof Set) return new Set();
  return Object.create(Object.getPrototypeOf(value));
}

function cloneAny<T>(value: T, seen: CloneMap): T {
  if (value === null || typeof value !== "object") return value;
  const cached = seen.get(value);
  if (cached) return cached as T;

  const out = emptyClone(value);
  seen.set(value, out);
  if (value instanceof Map) {
    const map = out as Map<unknown, unknown>;
    for (const [key, entry] of value.entries()) {
      map.set(cloneAny(key, seen), cloneAny(entry, seen));
    }
  } else if (value instanceof Set) {
    const set = out as Set<unknown>;
    for (const entry of value.values()) set.add(cloneAny(entry, seen));
  }

  const prototype = Object.getPrototypeOf(value);
  if (Object.getPrototypeOf(out) !== prototype) Object.setPrototypeOf(out, prototype);
  for (const key of Reflect.ownKeys(value)) {
    const desc = Object.getOwnPropertyDescriptor(value, key);
    if (!desc) continue;
    if ("value" in desc) {
      desc.value = cloneAny(desc.value, seen);
    }
    Object.defineProperty(out, key, desc);
  }

  return out as T;
}
