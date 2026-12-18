import { omitOwnOptions, transformSchemas } from '@supschema/core';
import { Object as ObjectSchema } from '@supschema/common-types/object/Object.js';
import { Model } from './Model.js';

/** Options that only matter to the database */
const DB_OPTIONS = ['unique', 'autoIncrement', 'dbName', 'dbSchema'];
/** Model options dropped when it becomes a plain `Object` */
const MODEL_OPTIONS = ['name', 'key', 'indexes', 'uniques', 'view'];

/**
 * Removes database-only options from all schemas in a value and turns every `Model` into a plain `Object`.
 * The return type still says `Model`.
 */
export const stripDbOptions = transformSchemas((schema) => {
  if (!(schema instanceof Model)) return omitOwnOptions(schema, DB_OPTIONS);
  const { properties, ...options } = { ...schema } as Record<string, unknown> & Pick<Model, 'properties'>;
  for (const key of [...DB_OPTIONS, ...MODEL_OPTIONS]) delete options[key];
  return ObjectSchema(properties, options);
});
