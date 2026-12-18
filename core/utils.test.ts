import { expect, it } from 'vitest';
import { callSuper, findDescriptorInPrototypeChain, getSuper, assertSerializable } from './utils.js';
import { Schema } from './Schema.js';

it('finds both own and inherited descriptors in the prototype chain', () => {
  class Base {
    get baseValue() {
      return 'base';
    }
  }

  class Derived extends Base {
    get derivedValue() {
      return 'derived';
    }
  }

  const instance = new Derived();

  const directDescriptor = findDescriptorInPrototypeChain(instance, 'derivedValue');
  expect(directDescriptor?.get?.call(instance)).toBe('derived');

  const inheritedDescriptor = findDescriptorInPrototypeChain(instance, 'baseValue');
  expect(inheritedDescriptor?.get?.call(instance)).toBe('base');
});

it('stops searching at the provided constructor boundary', () => {
  class GrandParent {
    get value() {
      return 'grand-parent';
    }
  }

  class Parent extends GrandParent {}
  class Child extends Parent {}

  const instance = new Child();

  expect(findDescriptorInPrototypeChain(instance, 'value', Parent)).toBeUndefined();
  expect(findDescriptorInPrototypeChain(instance, 'value', Child)).toBeUndefined();
});

it('returns the ancestor value for a property', () => {
  class Base {
    get value() {
      return 'base';
    }
  }

  class Derived extends Base {
    get value() {
      return 'derived';
    }
  }

  const instance = new Derived();

  expect(getSuper(instance, 'value')).toBe('base');
});

it('calls ancestor methods with the provided arguments', () => {
  class Base {
    greet(name: string) {
      return `hello ${name}`;
    }
  }

  class Derived extends Base {
    greet(name: string): string {
      return callSuper(this, 'greet', Derived, name) ?? '';
    }
  }

  const instance = new Derived();

  expect(instance.greet('world')).toBe('hello world');
});

it('assertSerializable', () => {
  const json = (v: unknown) => ['string', 'number', 'boolean'].includes(typeof v) || v === null || v === undefined;
  const fn = () => 1;
  for (const v of [0, null, undefined, 'fn', [], {}, [1, { a: [Schema({ b: 'c' } as never)] }]])
    expect(() => assertSerializable(v, 'value', json)).not.toThrow();
  const cases: [unknown, string][] = [
    [fn, "value: a function can't be serialized"],
    [{ list: [1, fn] }, 'value.list[1]: a function'],
    [Schema({ nested: { at: new Date(0) } } as never), 'value.nested.at: an instance of Date'],
    [{ big: 1n }, 'value.big: a bigint'],
    [{ s: Symbol('s') }, 'value.s: a symbol'],
    [Schema({ [Symbol('runtime')]: 1 } as never), 'value[Symbol(runtime)]: a symbol key'],
  ];
  for (const [v, message] of cases) expect(() => assertSerializable(v, 'value', json)).toThrow(message);
  expect(() => assertSerializable({ big: 1n }, 'value', (v) => typeof v === 'bigint')).not.toThrow();
});
