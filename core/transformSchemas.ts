import { getSchemaType, Schema } from './Schema.js';
import { extractOptionsModification, modifyOpts } from './optionsModification.js';
import { replaceSchemas } from './utils.js';

type Options = Record<PropertyKey, unknown>;

/** Creates a schema of the same type from these options */
const rebuild = (schema: Schema, options: Options): Schema => {
  const type = getSchemaType(schema);
  return type(...type.getConstructorArgs(options as never));
};

/**
 * Creates a function that replaces every schema in a value, including nested ones, with the result of `transform`.
 * Unchanged schemas keep their identity, and a schema used in several places becomes a single new object.
 */
export const transformSchemas = (transform: (schema: Schema) => Schema) => {
  const results = new WeakMap<Schema, Schema>();
  const transformSchema = (schema: Schema): Schema => {
    let result = results.get(schema);
    if (result) return result;
    const modification = extractOptionsModification(schema);
    let inner: Schema;
    if (modification) {
      const original = transformSchema(modification.originalSchema);
      const options = replaceSchemas(modification.options, transformSchema) as Options;
      inner =
        original === modification.originalSchema && options === modification.options
          ? schema
          : modifyOpts(original, options);
    } else {
      const type = getSchemaType(schema);
      const args = type.getConstructorArgs({ ...schema } as never);
      const transformed = args.map((arg) => replaceSchemas(arg, transformSchema));
      inner = transformed.every((arg, i) => arg === args[i]) ? schema : type(...transformed);
    }
    result = transform(inner);
    results.set(schema, result);
    return result;
  };
  return <T>(value: T): T => replaceSchemas(value, transformSchema) as T;
};

/** Removes these options from the schema itself, without touching nested schemas */
export const omitOwnOptions = (schema: Schema, keys: readonly PropertyKey[]): Schema => {
  const modification = extractOptionsModification(schema);
  const options = (modification?.options ?? { ...schema }) as Options;
  if (!keys.some((key) => Object.hasOwn(options, key))) return schema;
  const rest = { ...options };
  for (const key of keys) delete rest[key];
  if (!modification) return rebuild(schema, rest);
  return Reflect.ownKeys(rest).length ? modifyOpts(modification.originalSchema, rest) : modification.originalSchema;
};

/** Creates a function that removes these options from every schema in a value, including nested ones */
export const stripOptions = (keys: readonly PropertyKey[]) =>
  transformSchemas((schema) => omitOwnOptions(schema, keys));
