import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { getSchemaType, Schema } from '@supschema/core';
import { packageSchemaPathGetter } from './packageSchemaPathGetter.js';

let dir: string;
beforeEach(async () => {
  dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'supschema-paths-')));
});
afterEach(() => fs.rm(dir, { recursive: true, force: true }));

const write = async (file: string, contents: unknown) => {
  await fs.mkdir(path.dirname(path.join(dir, file)), { recursive: true });
  await fs.writeFile(path.join(dir, file), typeof contents === 'string' ? contents : JSON.stringify(contents));
};
const meta = (file: string) => ({ url: pathToFileURL(path.join(dir, file)).href }) as ImportMeta;

it('imports by the alias the package depends on and the subpath of exports, its own types relatively', async () => {
  // As pnpm installs an alias: the package in its own directory, linked under the alias
  const real = 'node_modules/.pnpm/@fork+types@1.0.0/node_modules/@fork/types';
  await write(`${real}/package.json`, { name: '@fork/types', exports: { './*': './dist/*' } });
  await write(`${real}/dist/object/Object.js`, '');
  await fs.mkdir(path.join(dir, 'node_modules/@lib'), { recursive: true });
  await fs.symlink(path.join(dir, real), path.join(dir, 'node_modules/@lib/types'));
  await write('package.json', { name: 'app', dependencies: { '@lib/types': 'npm:@fork/types@1.0.0' } });
  await write('src/types/Email.ts', '');

  const getter = packageSchemaPathGetter({ from: path.join(dir, 'src/domain') });
  expect(getter(meta(`${real}/dist/object/Object.js`))).toBe('@lib/types/object/Object.js');
  expect(getter(meta('src/types/Email.ts'))).toBe('../types/Email.ts');
});

it('takes the export conditions of the generated files', () => {
  const schema = getSchemaType(Schema()).importMeta;
  const from = new URL('.', import.meta.url);
  expect(packageSchemaPathGetter({ from, conditions: ['supschema-dev'] })(schema)).toBe('@supschema/core/Schema.ts');
  expect(() => packageSchemaPathGetter({ from })(schema)).toThrow("@supschema/core: Schema.ts isn't exported");
});

it('imports the root of exports and files of packages without exports', async () => {
  await write('node_modules/root/package.json', { name: 'root', exports: { '.': './dist/index.js' } });
  await write('node_modules/plain/package.json', { name: 'plain' });
  await write('node_modules/root/dist/index.js', '');
  await write('node_modules/plain/lib/Type.js', '');
  await write('package.json', { name: 'app' });
  const getter = packageSchemaPathGetter({ from: dir });
  expect(getter(meta('node_modules/root/dist/index.js'))).toBe('root');
  expect(getter(meta('node_modules/plain/lib/Type.js'))).toBe('plain/lib/Type.js');
});
