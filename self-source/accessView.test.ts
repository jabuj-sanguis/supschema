import { describe, expect, it } from 'vitest';
import { extractOptionsModification, modifyOpts, Schema } from '@supschema/core';
import { S } from '@supschema/common-types';
import { AutoIncrement, Model, Unique } from '@supschema/model-types';
import { accessView, isEmptied, isExposed } from './accessView.js';

// A column modifier as an application's, e.g. `$drizzle` of @supschema/drizzle: functions in an option
const withColumn = <T extends Schema>(schema: T): T => modifyOpts(schema, { column: [() => 'column'] } as never);

const Status = S.Enum({ requested: {}, done: {} });

const Order = Model(
  { name: 'Orders', key: ['id'], indexes: [{ fields: ['requestId'] }], description: 'An order' },
  {
    internal: S.String(),
    id: withColumn(S.String()).$expose(),
    requestId: S.String().$expose(),
    status: withColumn(Status).$expose(),
    notes: S.Nullable(S.String()).$expose(),
    token: Unique(S.Nullable(S.String())).$expose('admin'),
    decidedBy: S.Nullable(S.String().$expose('admin')),
  },
);

const keys = (schema: Schema) => Object.keys((schema as S.Object).properties);

describe('$expose', () => {
  it('marks a field for every view or for the views of a realm', () => {
    expect(isExposed(Order.properties.id, [])).toBe(true);
    expect(isExposed(Order.properties.token, [])).toBe(false);
    expect(isExposed(Order.properties.token, ['admin'])).toBe(true);
    // On the inner schema of a Nullable
    expect(isExposed(Order.properties.decidedBy, ['admin'])).toBe(true);
    expect(isExposed(Order.properties.internal, ['admin'])).toBe(false);
  });

  it('marks a field for the views of several realms', () => {
    const field = S.String().$expose('admin', 'partner');
    expect(field.expose).toEqual(['admin', 'partner']);
    expect(isExposed(field, ['partner'])).toBe(true);
    expect(isExposed(field, ['driver', 'admin'])).toBe(true);
    expect(isExposed(field, ['driver'])).toBe(false);
    expect(isExposed(field, [])).toBe(false);
    expect(S.String().$expose().expose).toBe(true);
  });

  it('keeps the type of the schema', () => {
    const marked: S.Nullable<S.String> = S.Nullable(S.String()).$expose('admin');
    expect(marked).toBeInstanceOf(S.Nullable);
  });
});

describe('accessView', () => {
  it('shows the fields with $expose() and with $expose of the realms, a Model as a plain Object', () => {
    const view = accessView(Order, []);
    expect(view.constructor).toBe(S.Object);
    expect(keys(view)).toEqual(['id', 'requestId', 'status', 'notes']);
    expect(keys(accessView(Order, ['admin']))).toEqual(['id', 'requestId', 'status', 'notes', 'token', 'decidedBy']);
    expect(keys(accessView(Order, ['other']))).toEqual(['id', 'requestId', 'status', 'notes']);
  });

  it('leaves out the options of the model and keeps the others', () => {
    const view = accessView(Order, []) as S.Object;
    expect({ ...view }).toEqual({ properties: view.properties, description: 'An order' });
    const plain = accessView(
      Model({ name: 'P', key: ['id'], dbSchema: 'x' }, { id: AutoIncrement(S.Int32()).$expose() }),
      [],
    );
    expect({ ...plain }).toEqual({ properties: { id: (plain as S.Object).properties.id } });
    expect({ ...(plain as S.Object).properties.id }).toEqual({});
  });

  it('returns a schema without anything to change as the same reference', () => {
    // $expose is left out: the original
    expect((accessView(Order, []) as S.Object).properties.notes).toBe(
      extractOptionsModification(Order.properties.notes)!.originalSchema,
    );
    const Plain = S.Object({ a: S.String().$expose(), b: S.Array(S.Nullable(S.Int32())).$expose() });
    const view = accessView(Plain, []) as S.Object;
    expect(view.properties.b).toBe(extractOptionsModification(Plain.properties.b)!.originalSchema);
    expect(accessView(Status, [])).toBe(Status);
  });

  it('gives the same view for the same schema and realms, and shares an equal view of other realms', () => {
    expect(accessView(Order, ['admin'])).toBe(accessView(Order, ['admin', 'admin']));
    const Shared = Model({ name: 'S', key: ['a'] }, { a: S.String().$expose(), b: S.String() });
    expect(accessView(Shared, [])).toBe(accessView(Shared, ['admin']));
    expect(accessView(Order, [])).not.toBe(accessView(Order, ['admin']));
  });

  it('rebuilds a modifyOpts chain without server-only options', () => {
    const view = accessView(Order, ['admin']) as S.Object;
    // Unique(S.Nullable(...)).$expose('admin'): only server-only options were modified, the original is left
    expect(view.properties.token).toBe(
      extractOptionsModification(extractOptionsModification(Order.properties.token)!.originalSchema)!.originalSchema,
    );
    // An option holding functions only is left out
    expect(view.properties.status).toBe(Status);
    const Described = S.Object({ a: modifyOpts(Unique(S.String()), { description: 'Kept' }).$expose() });
    const described = (accessView(Described, []) as S.Object).properties.a!;
    expect(extractOptionsModification(described)).toMatchObject({ options: { description: 'Kept' } });
    expect(extractOptionsModification(extractOptionsModification(described)!.originalSchema)).toBeUndefined();
    expect('unique' in described).toBe(false);
    expect('expose' in described).toBe(false);
  });

  it("leaves out the server's options", () => {
    const view = accessView(
      S.Object({
        a: AutoIncrement(S.Int32({ label: 'x' } as never)).$expose(),
        b: S.String({ name: 'kept on a non-model' } as never).$expose(),
      }),
      [],
    ) as S.Object;
    expect({ ...view.properties.a }).toEqual({ label: 'x' });
    expect({ ...view.properties.b }).toEqual({ name: 'kept on a non-model' });
    const Table = Model({ name: 'T', key: ['id'], dbSchema: 's', drizzleTable: { rls: true } } as never, {
      id: S.Int32().$expose(),
    });
    expect({ ...accessView(Table, []) }).toEqual({ properties: expect.any(Object) });
    const Enum = S.Enum({ a: {} }, { dbName: 'e', dbSchema: 's' });
    expect({ ...accessView(Enum, []) }).toEqual({ values: { a: {} } });
  });

  describe('an object inside a visible field', () => {
    const Inner = S.Object({ shown: S.String().$expose(), hidden: S.String() });

    it.each([
      ['Nullable', S.Nullable(Inner), (v: any) => v.schema],
      ['Optional', S.Optional(Inner), (v: any) => v.schema],
      ['Array', S.Array(Inner), (v: any) => v.items],
      ['Tuple', S.Tuple([S.String(), Inner]), (v: any) => v.items[1]],
      ['Record', S.Record(S.String(), Inner), (v: any) => v.values],
      ['Union', S.Union([S.Null(), Inner]), (v: any) => v.anyOf[1]],
      ['Intersect', S.Intersect([S.Object({ x: S.String().$expose() }), Inner]), (v: any) => v.allOf[1]],
    ])('loses its hidden fields in %s', (_, schema, inner) => {
      const view = accessView(S.Object({ field: (schema as S.DataValue).$expose() }), []) as S.Object;
      const field = extractOptionsModification(view.properties.field!)?.originalSchema ?? view.properties.field!;
      expect(field.constructor).toBe(schema.constructor);
      expect(keys(inner(field))).toEqual(['shown']);
    });
  });

  describe('Pick, Omit, Partial and Extend of a Model', () => {
    // As an Object: with @supschema/json-schema in the program, Pick and Omit don't accept a Model (`$jsonSchema`'s `this`)
    const OrderObject = Order as unknown as S.Object<typeof Order.properties>;

    it('show the visible fields of the Model only', () => {
      const omitted = accessView(S.Omit(OrderObject, ['notes']), []) as S.Omit<any>;
      expect(omitted).toBeInstanceOf(S.Omit);
      expect(keys(omitted)).toEqual(['id', 'requestId', 'status']);
      expect(omitted.object).toBe(accessView(Order, []));
      expect(keys(accessView(S.Omit(OrderObject, ['token']), ['admin']))).not.toContain('internal');

      const picked = accessView(S.Pick(OrderObject, ['id', 'token', 'internal']), []) as S.Pick<any>;
      expect(keys(picked)).toEqual(['id']);
      // A hidden field isn't named in the view
      expect(picked.keys).toEqual(['id']);
      expect((accessView(S.Omit(OrderObject, ['token']), []) as S.Omit<any>).keys).toEqual([]);

      expect(keys(accessView(S.Partial(OrderObject), []))).toEqual(['id', 'requestId', 'status', 'notes']);
      const extended = accessView(S.Extend(OrderObject, { extra: S.String().$expose(), secret: S.String() }), []);
      expect(keys(extended)).toEqual(['id', 'requestId', 'status', 'notes', 'extra']);
    });
  });

  it('throws for $expose twice on a field or where it has no effect', () => {
    const twice = S.Object({ a: S.Nullable(S.String().$expose()).$expose() });
    expect(() => accessView(twice, [], { name: 'T' })).toThrow('T.a: $expose twice, put it once on the field');
    const items = S.Object({ a: S.Array(S.String().$expose()).$expose() });
    expect(() => accessView(items, [], { name: 'T' })).toThrow(
      'T.a[]: $expose has no effect here, put it on the field',
    );
    const members = S.Object({ a: S.Union([S.String().$expose('admin'), S.Null()]).$expose() });
    expect(() => accessView(members, [], { name: 'T' })).toThrow('T.a[]: $expose has no effect here');
    expect(() => accessView(S.String().$expose(), [], { name: 'T' })).toThrow('T: $expose has no effect here');
    // Even in a field the view doesn't show
    const hidden = S.Object({ a: S.Array(S.String().$expose()) });
    expect(() => accessView(hidden, ['admin'], { name: 'T' })).toThrow('T.a[]: $expose has no effect here');
  });

  it('throws for a visible field none of whose fields is visible', () => {
    const Driver = S.Object({ name: S.String().$expose('admin') });
    const Transport = Model(
      { name: 'Transport', key: ['id'] },
      { id: S.Int32().$expose(), driver: S.Nullable(Driver).$expose(), drivers: S.Array(Driver).$expose() },
    );
    expect(() => accessView(Transport, [], { name: 'Transport' })).toThrow(
      'Transport.driver: visible, but none of its fields is',
    );
    expect(() => accessView(Transport, ['partner'], { name: 'Transport' })).toThrow(
      'Transport.driver: visible for [partner], but none of its fields is',
    );
    expect(keys(accessView(Transport, ['admin']))).toEqual(['id', 'driver', 'drivers']);
  });

  it('leaves options holding functions out', () => {
    const Refined = S.String({ minLength: 1, check: () => true } as never);
    const M = Model({ name: 'M', key: ['id'] }, { id: S.Int32().$expose(), refined: Refined.$expose('admin') });
    const refined = (accessView(M, ['admin']) as S.Object).properties.refined!;
    expect({ ...refined }).toEqual({ minLength: 1 });
    // A modification setting functions only is left out: the view is the original
    const Modified = modifyOpts(S.String(), { zodWith: [() => true] } as never);
    const array = (accessView(S.Object({ a: S.Array(Modified).$expose() }), []) as S.Object).properties.a as S.Array;
    expect(array.items).toBe(extractOptionsModification(Modified)!.originalSchema);
  });

  it('isEmptied finds an object without fields, also inside', () => {
    const Hidden = Model({ name: 'H', key: ['id'] }, { id: S.Int32(), name: S.String().$expose('admin') });
    expect(isEmptied(Hidden, accessView(Hidden, []))).toBe(true);
    expect(isEmptied(Hidden, accessView(Hidden, ['admin']))).toBe(false);
    const Empty = S.Object({});
    expect(isEmptied(Empty, accessView(Empty, []))).toBe(false);
    const Wrapped = S.Array(S.Nullable(Hidden));
    expect(isEmptied(Wrapped, accessView(Wrapped, []))).toBe(true);
    expect(isEmptied(Wrapped, accessView(Wrapped, ['admin']))).toBe(false);
  });
});
