import { Schema } from './Schema.js';

export type Evaluate<T> = T extends infer O ? { [K in keyof O]: O[K] } : never;

type ConstructorFn = ((...args: any[]) => object) | (new () => object);
export const findDescriptorInPrototypeChain = <T extends object, K extends keyof T>(
  self: T,
  key: K,
  stopAtConstructor?: ConstructorFn,
) => {
  let proto = self;

  while (proto && proto !== stopAtConstructor?.prototype) {
    const descriptor = Object.getOwnPropertyDescriptor(proto, key);
    if (descriptor) return descriptor;
    proto = Object.getPrototypeOf(proto);
  }
};

export const getSuper = <T extends object, K extends keyof T>(
  self: T,
  key: K,
  startingAncestorConstructor?: ConstructorFn,
): any extends T[K] ? never : T[K] | undefined => {
  const descriptor =
    findDescriptorInPrototypeChain(
      Object.getPrototypeOf(startingAncestorConstructor?.prototype ?? Object.getPrototypeOf(self)),
      key,
    ) ?? {};
  return descriptor.get ? descriptor.get.call(self) : descriptor.value;
};

export const callSuper = <K extends string, Args extends any[], T extends { [key in K]: (...args: Args) => any }>(
  self: T,
  key: K,
  startingAncestorConstructor: ConstructorFn,
  ...args: Args
): any extends T[K] ? never : ReturnType<T[K]> | undefined =>
  (getSuper(self, key, startingAncestorConstructor) as any)?.apply(self, args);

export const isPlainObject = (value: unknown): value is Record<PropertyKey, unknown> => {
  if (typeof value !== 'object' || value === null) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};

const describe = (value: unknown) =>
  typeof value === 'object' && value !== null
    ? `an instance of ${value.constructor?.name ?? 'an unknown class'}`
    : `a ${typeof value === 'bigint' ? 'bigint' : typeof value}`;

/** Throws if the value contains anything that can't be serialized, e.g. a function, a symbol key or a class instance */
export const assertSerializable = (value: unknown, name: string, isPrimitive: (value: unknown) => boolean) => {
  const checked = new WeakSet<object>();
  const check = (value: unknown, path: string) => {
    if (Array.isArray(value)) return value.forEach((item, i) => check(item, `${path}[${i}]`));
    if (typeof value === 'object' && value !== null && (isPlainObject(value) || value instanceof Schema)) {
      if (checked.has(value)) return;
      checked.add(value);
      for (const key of Reflect.ownKeys(value)) {
        if (!Object.prototype.propertyIsEnumerable.call(value, key)) continue;
        if (typeof key === 'symbol') fail(`${path}[${String(key)}]`, 'a symbol key');
        else check((value as Record<string, unknown>)[key], `${path}.${key}`);
      }
      return;
    }
    const primitive = (typeof value !== 'object' || value === null) && typeof value !== 'function';
    if (!primitive || !isPrimitive(value)) fail(path, describe(value));
  };
  const fail = (path: string, what: string): never => {
    throw new Error(`${name}${path}: ${what} can't be serialized, remove the option before, e.g. with stripOptions`);
  };
  check(value, '');
};

/** Replaces the schemas found in a value, including inside arrays and plain objects, but not inside the schemas */
export const replaceSchemas = (value: unknown, fn: (schema: Schema, path: string) => Schema, path = ''): unknown => {
  if (value instanceof Schema) return fn(value, path);
  if (Array.isArray(value)) {
    const replaced = value.map((item) => replaceSchemas(item, fn, `${path}[]`));
    return replaced.every((item, i) => item === value[i]) ? value : replaced;
  }
  if (isPlainObject(value)) {
    const keys = Reflect.ownKeys(value);
    const replaced: Record<PropertyKey, unknown> = {};
    for (const key of keys) replaced[key] = replaceSchemas(value[key], fn, `${path}.${String(key)}`);
    return keys.every((key) => replaced[key] === value[key]) ? value : replaced;
  }
  return value;
};
