import { it, expect } from 'vitest';
import { Schema } from '@supschema/core';
import { deserializeSchemaValue, serializeSchema, serializeSchemaValue } from './index.js';
import { testPathGetter } from '@supschema/core/testUtils.js';

it('serializes primitive schema', () => {
  const schema = Schema();

  expect(serializeSchema(schema)).toEqual(['___SCHEMA___', 'supschema/core/Schema']);
});

it('serializes and deserializes a schema with nested schema values', async () => {
  const schema = Schema({ foo: 'bar', nested: [Schema({ value: 'x' })] });
  const serialized = serializeSchema(schema, testPathGetter);
  const deserialized = await deserializeSchemaValue(serialized);

  expect(deserialized).toEqual(schema);
});

it("throws for values JSON can't hold, with their path", () => {
  const fn = () => 1;
  expect(() => serializeSchema(Schema({ list: [1, fn] } as never))).toThrow(
    "schema.list[1]: a function can't be serialized",
  );
  expect(() => serializeSchema(Schema({ nested: [Schema({ big: 1n } as never)] } as never))).toThrow(
    'schema.nested[0].big: a bigint',
  );
  expect(() => serializeSchemaValue({ [Symbol('runtime')]: 1 })).toThrow('value[Symbol(runtime)]: a symbol key');
});
