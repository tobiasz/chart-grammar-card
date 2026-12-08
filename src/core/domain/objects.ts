// Lookups that treat every key as data. Names from YAML and Home Assistant ("constructor", "toString") must not
// reach Object.prototype, so keyed reads go through these.

/** An object (not null, not an array): a YAML mapping. */
export function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** True when `object` is an object with its own property `key`. */
export function hasOwn(object: unknown, key: unknown): boolean {
  return object !== null && typeof object === 'object' && Object.hasOwn(object, String(key));
}

/** `object[key]` when it is an own property, else undefined. */
export function ownValue<T>(object: Readonly<Record<string, T>> | null | undefined, key: unknown): T | undefined {
  return object && hasOwn(object, key) ? object[String(key)] : undefined;
}

/** An object without a prototype, so any key can be stored and read back. */
export function dictionary<T>(entries: Readonly<Record<string, T>> = {}): Record<string, T> {
  return Object.assign(Object.create(null) as Record<string, T>, entries);
}

/** Sets `object[key]` as an own data property: a key from data ("__proto__") never reaches the prototype. */
export function setOwn(object: Record<string, unknown>, key: string, value: unknown): void {
  Object.defineProperty(object, key, { value, writable: true, enumerable: true, configurable: true });
}
