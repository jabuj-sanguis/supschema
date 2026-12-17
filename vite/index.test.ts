import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createServer, type Plugin, type ResolvedConfig, type ViteDevServer } from 'vite';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { generate, supschemaGenerate } from './index.js';

let root: string;
const file = (name: string) => path.join(root, name);
const write = async (name: string, contents: string) => {
  await fs.mkdir(path.dirname(file(name)), { recursive: true });
  await fs.writeFile(file(name), contents);
};
const read = (name: string) => fs.readFile(file(name), 'utf8').catch(() => undefined);

// A generator like a project's: a file per source module of src/, each listing the module's exports
const ENTRY = `
import fs from 'node:fs';
import { suffix } from './suffix.ts';
const dir = new URL('./src/', import.meta.url);
const files: Record<string, string> = {};
for (const name of fs.readdirSync(dir).filter((name) => !name.endsWith('.gen.ts'))) {
  const module = await import(new URL(name, dir).href);
  files[\`src/\${name.replace(/\\.ts$/, '.gen.ts')}\`] = Object.keys(module).join(',') + suffix;
}
export default { files, clean: { dir: 'src', isGenerated: (path: string) => path.endsWith('.gen.ts') } };
`;

beforeEach(async () => {
  root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'supschema-vite-')));
  await write('entry.ts', ENTRY);
  await write('suffix.ts', `export const suffix: string = '\\n';`);
  await write('src/user.ts', `export const User = 1; export const Role = 2;`);
  await write('src/stale.gen.ts', '');
});
afterEach(() => fs.rm(root, { recursive: true, force: true }));

it('writes the files of the entry, removes the stale ones and gives what it loaded', async () => {
  const result = await generate({ entry: 'entry.ts', root });
  expect(result.written).toEqual([file('src/user.gen.ts')]);
  expect(result.removed).toEqual([file('src/stale.gen.ts')]);
  expect(result.dependencies.sort()).toEqual([file('src/user.ts'), file('suffix.ts')]);
  expect(await read('src/user.gen.ts')).toBe('User,Role\n');

  // A fresh module graph: the changed module, not a cached one
  await write('src/user.ts', `export const User = 1;`);
  expect((await generate({ entry: 'entry.ts', root })).written).toEqual([file('src/user.gen.ts')]);
  expect(await read('src/user.gen.ts')).toBe('User\n');
  expect((await generate({ entry: 'entry.ts', root })).written).toEqual([]);
});

it('writes the files of several outputs and cleans the directory of each', async () => {
  await write('other/stale.txt', '');
  await write('other/kept.md', '');
  await write(
    'entry.ts',
    `export default [
      { files: { 'src/a.gen.ts': 'a' }, clean: { dir: 'src', isGenerated: (path) => path.endsWith('.gen.ts') } },
      { files: { 'other/b.txt': 'b' }, clean: { dir: 'other', isGenerated: (path) => path.endsWith('.txt') } },
      { files: { 'c.ts': 'c' } },
    ];`,
  );
  const result = await generate({ entry: 'entry.ts', root });
  expect(result.written).toEqual([file('src/a.gen.ts'), file('other/b.txt'), file('c.ts')]);
  expect(result.removed.sort()).toEqual([file('other/stale.txt'), file('src/stale.gen.ts')]);
  expect(await read('other/kept.md')).toBe('');

  await write('entry.ts', `export default [{ files: { 'a.ts': '' } }, { files: { './a.ts': '' } }];`);
  await expect(generate({ entry: 'entry.ts', root })).rejects.toThrow('./a.ts is generated more than once');
});

it('loads the packages of noExternal with the given conditions', async () => {
  // A workspace package: linked into node_modules, its files outside of it, like SupSchema's in a monorepo
  await write(
    'packages/conditional/package.json',
    JSON.stringify({
      name: 'conditional',
      type: 'module',
      exports: { custom: './custom.ts', default: './default.js' },
    }),
  );
  await write('packages/conditional/custom.ts', `export default 'custom' as string;`);
  await write('packages/conditional/default.js', `export default 'default';`);
  await fs.mkdir(file('node_modules'));
  await fs.symlink(file('packages/conditional'), file('node_modules/conditional'));
  await write('entry.ts', `import which from 'conditional'; export default { files: { 'which.txt': which } };`);

  await generate({ entry: 'entry.ts', root, noExternal: ['conditional'], conditions: ['custom'] });
  expect(await read('which.txt')).toBe('custom');
  // Without noExternal Node loads it, with its conditions
  await generate({ entry: 'entry.ts', root, conditions: ['custom'] });
  expect(await read('which.txt')).toBe('default');
});

const pluginHooks = (plugin: Plugin) =>
  plugin as Plugin & {
    configResolved: (config: Partial<ResolvedConfig>) => void;
    buildStart: () => Promise<void>;
  };

it('fails the build when generating fails', async () => {
  await write('entry.ts', `throw new Error('broken');`);
  const plugin = pluginHooks(supschemaGenerate({ entry: 'entry.ts' }));
  plugin.configResolved({ root, command: 'build', logger: { info: vi.fn(), error: vi.fn() } as never });
  await expect(plugin.buildStart()).rejects.toThrow('broken');
});

let server: ViteDevServer | undefined;
afterEach(async () => {
  await server?.close();
  server = undefined;
});

it('generates when the dev server starts and again when a source changes or is added', { timeout: 15000 }, async () => {
  const error = vi.fn();
  server = await createServer({
    root,
    configFile: false,
    logLevel: 'silent',
    customLogger: {
      info: vi.fn(),
      warn: vi.fn(),
      warnOnce: vi.fn(),
      error,
      clearScreen: vi.fn(),
      hasErrorLogged: () => false,
      hasWarned: false,
    },
    server: { middlewareMode: true, ws: false },
    plugins: [supschemaGenerate({ entry: 'entry.ts' })],
  });
  await vi.waitFor(async () => expect(await read('src/user.gen.ts')).toBe('User,Role\n'));
  expect(await read('src/stale.gen.ts')).toBeUndefined();

  await write('suffix.ts', `export const suffix: string = ';\\n';`);
  await vi.waitFor(async () => expect(await read('src/user.gen.ts')).toBe('User,Role;\n'), { timeout: 5000 });

  await write('src/post.ts', `export const Post = 1;`);
  await vi.waitFor(async () => expect(await read('src/post.gen.ts')).toBe('Post;\n'), { timeout: 5000 });

  // A failing run is logged, the server keeps going
  await write('src/post.ts', `export const = ;`);
  await vi.waitFor(() => expect(error).toHaveBeenCalled(), { timeout: 5000 });
  await write('src/post.ts', `export const Post = 1, Comment = 2;`);
  await vi.waitFor(async () => expect(await read('src/post.gen.ts')).toBe('Post,Comment;\n'), { timeout: 5000 });
});
