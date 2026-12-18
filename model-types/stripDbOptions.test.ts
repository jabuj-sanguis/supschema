import { expect, it } from 'vitest';
import { extractOptionsModification } from '@supschema/core';
import { S } from '@supschema/common-types';
import { AutoIncrement, Model, ModelRelation, Unique } from './index.js';
import { stripDbOptions } from './stripDbOptions.js';

const Status = S.Enum({ open: {} }, { dbName: 'status', dbSchema: 'app' });
const Customer = Model({ name: 'Customers', key: ['id'] }, { id: S.Int32() });
const Order = Model(
  { name: 'Orders', key: ['id'], dbSchema: 'app', indexes: [{ fields: ['code'] }], description: 'An order' },
  { id: AutoIncrement(S.Int32()), code: Unique(S.String()), status: Status, customer: S.Nullable(Customer) },
);

it('makes a Model a plain Object and removes the options of databases', () => {
  const { Order: order } = stripDbOptions({ Order });
  expect(order.constructor).toBe(S.Object);
  expect({ ...order }).toEqual({ properties: order.properties, description: 'An order' });
  expect(order.properties.id).toBe(extractOptionsModification(Order.properties.id)!.originalSchema);
  expect(order.properties.code).toBe(extractOptionsModification(Order.properties.code)!.originalSchema);
  expect({ ...order.properties.status }).toEqual({ values: { open: {} } });
  expect(order.properties.customer.schema.constructor).toBe(S.Object);
});

it('gives one object for a schema used in several places', () => {
  const cleaned = stripDbOptions({ Status, Customer, Order });
  expect(cleaned.Order.properties.status).toBe(cleaned.Status);
  expect(cleaned.Order.properties.customer.schema).toBe(cleaned.Customer);
  expect(stripDbOptions(Order)).toBe(cleaned.Order);
  const Plain = S.Object({ a: S.String() });
  expect(stripDbOptions(Plain)).toBe(Plain);
});

it('leaves values other than schemas', () => {
  const relation = ModelRelation(Order, 'customer', ['id'], Customer, 'orders', ['id']);
  const cleaned = stripDbOptions({ relation, count: 1 });
  expect(cleaned.count).toBe(1);
  expect(cleaned.relation).toBeInstanceOf(ModelRelation);
});
