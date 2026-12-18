import { createType, defineConstructor, extend, SchemaOptions } from '@supschema/core';
import DataValue from '../DataValue.js';

export interface Optional<S extends DataValue> extends DataValue {
  /** Always `true`; lets TypeScript tell an `Optional` from a `Nullable` */
  readonly $optional: true;
  schema: S;
}

export const Optional = createType(
  import.meta,
  DataValue,
  defineConstructor(
    <S extends DataValue>(schema: S, opts?: Omit<SchemaOptions<Optional<S>>, 'schema'>): SchemaOptions<Optional<S>> =>
      ({
        schema,
        ...opts,
      }) as never,
  ),
  ({ schema, ...opts }) => [schema, opts] as const,
);
extend(Optional, { $optional: true } as never);

export default Optional;
