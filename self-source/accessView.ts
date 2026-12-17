import { extractOptionsModification, getSchemaType, modifyOpts, Schema } from '@supschema/core';
import { serializableEntries } from '@supschema/core/utils.js';
import { Array as ArraySchema } from '@supschema/common-types/Array.js';
import { Object as ObjectSchema, ObjectProperties } from '@supschema/common-types/object/Object.js';
import { Omit as OmitSchema } from '@supschema/common-types/object/Omit.js';
import { Pick as PickSchema } from '@supschema/common-types/object/Pick.js';
import { Record as RecordSchema } from '@supschema/common-types/Record.js';
import { DataValue } from '@supschema/common-types/DataValue.js';
import { Extend as ExtendSchema } from '@supschema/common-types/object/Extend.js';
import { Partial as PartialSchema } from '@supschema/common-types/object/Partial.js';
import { Nullable } from '@supschema/common-types/Nullable.js';
import { Optional } from '@supschema/common-types/object/Optional.js';
import { Model } from '@supschema/model-types/Model.js';
import './common-types/DataValue.js';

type Options = Record<PropertyKey, unknown>;

/** The schema and the inner ones of Nullable and Optional: a field's links, `$expose` goes on one of them */
export const fieldLinks = (schema: DataValue): DataValue[] =>
  schema instanceof Nullable || schema instanceof Optional ? [schema, ...fieldLinks(schema.schema)] : [schema];

/** Where the field's `$expose` is, on itself or on the inner schema of a Nullable or Optional */
export const exposureOf = (schema: DataValue): DataValue['expose'] =>
  fieldLinks(schema).find((link) => link.expose !== undefined)?.expose;

/** Whether a view of these realms shows the field */
export const isExposed = (schema: DataValue, realms: readonly string[]): boolean => {
  const expose = exposureOf(schema);
  return expose === true || (expose?.some((realm) => realms.includes(realm)) ?? false);
};

interface ViewContext {
  key: string;
  realms: readonly string[];
  cache: WeakMap<Schema, Schema>;
}

// One cache per set of realms: the same schema gives the same view, so views referring to one another still do
const caches = new Map<string, WeakMap<Schema, Schema>>();

export interface AccessViewOptions {
  /** The schema's name in error messages, e.g. its export's */
  name?: string;
}

/**
 * The schema as a view of these realms sees it, e.g. a browser: an object keeps the fields with `$expose()` and with
 * `$expose(...realms)` naming one of the realms, a `Model` becomes a plain `Object`, and the options only the server needs
 * (`SERVER_OPTIONS`, `MODEL_OPTIONS`: database settings and the like) are left out. Applies to objects nested in a visible field too. A schema without
 * anything to change is returned itself, the same schema and realms always give the same view.
 *
 * Options holding functions are left out, like self-source does. Throws for `$expose` twice on a field or where it has no
 * effect and for a visible field none of whose fields is visible.
 */
export const accessView = <S extends Schema>(
  schema: S,
  realms: readonly string[],
  opts?: AccessViewOptions,
): Schema => {
  const unique = [...new Set(realms)].sort();
  const key = JSON.stringify(unique);
  let cache = caches.get(key);
  if (!cache) caches.set(key, (cache = new WeakMap()));
  const name = opts?.name ?? 'schema';
  checkExposed(schema, name, false);
  return view(schema, { key, realms: unique, cache }, name);
};

const view = (schema: Schema, ctx: ViewContext, path: string): Schema => {
  let result = ctx.cache.get(schema);
  if (result) return result;
  result = derive(schema, ctx, path);
  // Equal to the view of other realms: the same schema, so a generator declares it once
  if (result !== schema) {
    for (const [key, cache] of caches) {
      const other = key !== ctx.key && cache.get(schema);
      if (other && isAlike(other, result)) {
        result = other;
        break;
      }
    }
  }
  ctx.cache.set(schema, result);
  return result;
};

/** Objects whose properties come from the constructor's arguments: their views are built from the views of these */
const isDerivedObject = (schema: Schema) =>
  schema instanceof PickSchema ||
  schema instanceof OmitSchema ||
  schema instanceof PartialSchema ||
  schema instanceof ExtendSchema;

const visibleProperties = (properties: ObjectProperties, realms: readonly string[]) =>
  Object.fromEntries(Object.entries(properties).filter(([, property]) => isExposed(property, realms)));

/** Options only the server needs, left out of every view: of model-types and of database applications */
const SERVER_OPTIONS = new Set(['expose', 'unique', 'autoIncrement', 'dbName', 'dbSchema', 'drizzleTable']);
/** Options of a `Model` only the server needs: a view makes it a plain object */
const MODEL_OPTIONS = new Set(['name', 'key', 'indexes', 'uniques', 'view']);

/** The options of the schema in the view: without the server's ones and without functions, see `isUnserializable` */
const viewOptions = (schema: Schema, options: Options): Options =>
  Object.fromEntries(
    serializableEntries(options).filter(
      ([key]) => !SERVER_OPTIONS.has(key) && !(schema instanceof Model && MODEL_OPTIONS.has(key)),
    ),
  );

const derive = (schema: Schema, ctx: ViewContext, path: string): Schema => {
  // From modifyOpts: modified again from the original's view, so an unchanged schema stays a reference
  const modification = extractOptionsModification(schema);
  if (modification) {
    const original = view(modification.originalSchema, ctx, path);
    const options = viewOptions(schema, modification.options as Options);
    if (original === modification.originalSchema && sameKeys(options, modification.options as Options)) return schema;
    return Reflect.ownKeys(options).length ? modifyOpts(original, options) : original;
  }

  const own = viewOptions(schema, { ...schema } as Options);
  if (schema instanceof ObjectSchema && !isDerivedObject(schema)) {
    const { properties, ...options } = own as Options & { properties: ObjectProperties };
    const shown: ObjectProperties = {};
    for (const [key, property] of Object.entries(visibleProperties(properties, ctx.realms))) {
      shown[key] = view(property, ctx, `${path}.${key}`) as DataValue;
    }
    // A Model or another type of object becomes a plain one: the browser needs no table
    const unchanged =
      getSchemaType(schema) === ObjectSchema &&
      sameKeys(own, { ...schema } as Options) &&
      sameKeys(shown, properties as Options);
    return unchanged ? schema : checkFields(schema, ObjectSchema(shown, options), ctx, path);
  }

  const type = getSchemaType(schema);
  const optionsChanged = !sameKeys(own, { ...schema } as Options);
  // The schemas inside are values of the constructor's arguments, not functions: an Object's properties
  const args = type.getConstructorArgs(own);
  // Fields of the mixin as of an object
  if (schema instanceof ExtendSchema) args[1] = visibleProperties(args[1] as ObjectProperties, ctx.realms);
  const inner = schema instanceof ArraySchema || schema instanceof RecordSchema ? `${path}[]` : path;
  const viewArgs = args.map((arg) => mapSchemas(arg, inner, (s, p) => view(s, ctx, p)));
  // A hidden field isn't named in the browser's source: keys of Pick and Omit present in the object's view only
  if (schema instanceof PickSchema || schema instanceof OmitSchema) {
    const object = viewArgs[0] as ObjectSchema;
    const keys = viewArgs[1] as string[];
    const present = keys.filter((key) => key in object.properties);
    if (present.length !== keys.length) viewArgs[1] = present;
  }
  const originalArgs = type.getConstructorArgs({ ...schema } as never);
  if (!optionsChanged && viewArgs.every((arg, i) => isEqual(arg, originalArgs[i]))) return schema;
  return checkFields(schema, type(...viewArgs), ctx, path);
};

/** The view of an object: throws for a visible field none of whose fields is visible, the browser would get `{}` */
const checkFields = (schema: Schema, result: Schema, ctx: ViewContext, path: string) => {
  if (result instanceof ObjectSchema && schema instanceof ObjectSchema) {
    for (const [key, property] of Object.entries(result.properties)) {
      const original = schema.properties[key];
      if (original && isEmptied(original, property)) {
        const realms = ctx.realms.length ? ` for [${ctx.realms.join(', ')}]` : '';
        throw new Error(`${path}.${key}: visible${realms}, but none of its fields is`);
      }
    }
  }
  return result;
};

// The schemas already checked, as fields and as other schemas: the result doesn't depend on the realms
const checked = { field: new WeakSet<Schema>(), other: new WeakSet<Schema>() };

/** `$expose` decides once on a field: on the field or on the inner schema of its Nullable or Optional, nowhere else */
const checkExposed = (schema: Schema, path: string, field: boolean) => {
  const memo = field ? checked.field : checked.other;
  if (memo.has(schema)) return;
  const links = schema instanceof DataValue ? fieldLinks(schema) : [schema as DataValue];
  const marks = links.filter((link) => link.expose !== undefined).length;
  if (field && marks > 1) throw new Error(`${path}: $expose twice, put it once on the field`);
  if (!field && marks > 0) throw new Error(`${path}: $expose has no effect here, put it on the field`);

  const core = links.at(-1)!;
  if (core instanceof ObjectSchema && !isDerivedObject(core)) {
    for (const [key, property] of Object.entries(core.properties)) checkExposed(property, `${path}.${key}`, true);
  } else {
    const args = getSchemaType(core).getConstructorArgs(core);
    if (core instanceof ExtendSchema) {
      for (const [key, property] of Object.entries(args[1] as ObjectProperties)) {
        checkExposed(property, `${path}.${key}`, true);
      }
      args.splice(1, 1);
    }
    const inner = core instanceof ArraySchema || core instanceof RecordSchema ? `${path}[]` : path;
    for (const arg of args) mapSchemas(arg, inner, (s, p) => (checkExposed(s, p, false), s));
  }
  memo.add(schema);
};

/**
 * Whether the view of an object with fields has none, also of an object inside, e.g. in a Nullable or an Array. A
 * generator leaves out such a view: importing it should fail rather than give `{}`.
 */
export const isEmptied = (schema: Schema, view: Schema): boolean => {
  if (schema === view) return false;
  if (schema instanceof ObjectSchema && view instanceof ObjectSchema) {
    return !Object.keys(view.properties).length && !!Object.keys(schema.properties).length;
  }
  if (getSchemaType(schema) !== getSchemaType(view)) return false;
  const args = getSchemaType(schema).getConstructorArgs(schema);
  const viewArgs = getSchemaType(view).getConstructorArgs(view);
  return args.some((arg, i) => someSchemaPair(arg, viewArgs[i], isEmptied));
};

const sameKeys = (a: Options, b: Options) => {
  const keys = Reflect.ownKeys(a);
  return keys.length === Reflect.ownKeys(b).length && keys.every((key) => key in b && a[key] === b[key]);
};

const isPlainObject = (value: unknown): value is Options => {
  if (typeof value !== 'object' || value === null) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};

/** The value with every schema inside replaced, itself if none changes */
const mapSchemas = (value: unknown, path: string, fn: (schema: Schema, path: string) => Schema): unknown => {
  if (value instanceof Schema) return fn(value, path);
  if (Array.isArray(value)) {
    const mapped = value.map((item) => mapSchemas(item, `${path}[]`, fn));
    return mapped.every((item, i) => item === value[i]) ? value : mapped;
  }
  if (isPlainObject(value)) {
    const keys = Reflect.ownKeys(value);
    const mapped: Options = {};
    for (const key of keys) mapped[key] = mapSchemas(value[key], `${path}.${String(key)}`, fn);
    return keys.every((key) => mapped[key] === value[key]) ? value : mapped;
  }
  return value;
};

const someSchemaPair = (a: unknown, b: unknown, fn: (a: Schema, b: Schema) => boolean): boolean => {
  if (a instanceof Schema && b instanceof Schema) return fn(a, b);
  if (Array.isArray(a) && Array.isArray(b)) return a.some((item, i) => someSchemaPair(item, b[i], fn));
  if (isPlainObject(a) && isPlainObject(b)) return Reflect.ownKeys(b).some((key) => someSchemaPair(a[key], b[key], fn));
  return false;
};

/** Of one type and with equal constructor arguments; schemas inside are compared by reference */
const isAlike = (a: Schema, b: Schema) => {
  if (getSchemaType(a) !== getSchemaType(b)) return false;
  const ma = extractOptionsModification(a);
  const mb = extractOptionsModification(b);
  if (ma || mb) {
    return !!ma && !!mb && ma.originalSchema === mb.originalSchema && isEqual(ma.options, mb.options);
  }
  return isEqual(getSchemaType(a).getConstructorArgs(a), getSchemaType(b).getConstructorArgs(b));
};

const isEqual = (a: unknown, b: unknown): boolean => {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((item, i) => isEqual(item, b[i]));
  if (isPlainObject(a) && isPlainObject(b)) {
    const keys = Reflect.ownKeys(a);
    return keys.length === Reflect.ownKeys(b).length && keys.every((key) => key in b && isEqual(a[key], b[key]));
  }
  return false;
};
