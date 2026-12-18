import { expect, it } from 'vitest';
import { Schema } from './Schema.js';
import { extractOptionsModification, modifyOpts } from './optionsModification.js';
import { omitOwnOptions, stripOptions, transformSchemas } from './transformSchemas.js';

const runtime = Symbol('runtime');

it('removes options of the schemas inside and of the originals of modifyOpts', () => {
  const Inner = modifyOpts(Schema({ a: 1, audit: true } as never), { [runtime]: [() => 1], b: 2 } as never);
  const Outer = Schema({ nested: [Inner], audit: true } as never);
  const remove = stripOptions(['audit', runtime]);
  const result = remove(Outer) as Schema & { nested: Schema[] };

  expect({ ...result }).toEqual({ nested: [expect.any(Schema)] });
  const inner = result.nested[0]!;
  expect(extractOptionsModification(inner)!.options).toEqual({ b: 2 });
  expect({ ...extractOptionsModification(inner)!.originalSchema }).toEqual({ a: 1 });
  expect(runtime in inner).toBe(false);
});

it('keeps a schema with nothing to remove, and gives the same result for the same schema', () => {
  const remove = stripOptions(['audit']);
  const Plain = Schema({ nested: Schema({ a: 1 }) } as never);
  expect(remove(Plain)).toBe(Plain);

  const Shared = Schema({ audit: true } as never);
  const result = remove({ a: { x: Shared }, b: [Shared] });
  expect(result.a.x).toBe(result.b[0]);
  expect(remove(Shared)).toBe(result.a.x);
  // Only removed options: the original
  const Original = Schema();
  expect(remove(modifyOpts(Original, { audit: true } as never))).toBe(Original);
});

it('transforms the schemas inner ones first', () => {
  const seen: unknown[] = [];
  const Inner = Schema({ name: 'inner' } as never);
  const transform = transformSchemas((schema) => {
    seen.push((schema as Schema & { name?: string }).name);
    return schema;
  });
  transform(Schema({ name: 'outer', inner: Inner } as never));
  expect(seen).toEqual(['inner', 'outer']);
});

it('omitOwnOptions removes the own options only', () => {
  const Original = Schema({ audit: true } as never);
  const modified = omitOwnOptions(modifyOpts(Original, { b: 1, audit: false } as never), ['audit']);
  expect(extractOptionsModification(modified)).toMatchObject({ originalSchema: Original, options: { b: 1 } });
});
