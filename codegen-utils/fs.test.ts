import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { writeFiles } from './fs.js';

let dir: string;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'supschema-fs-'));
});
afterEach(() => fs.rm(dir, { recursive: true, force: true }));

const file = (name: string) => path.join(dir, name);
const isGenerated = (path: string) => path.endsWith('.gen.ts');

it('writes the files, creating their directories', async () => {
  const result = await writeFiles({ [file('a.gen.ts')]: 'a', [file('sub/b.gen.ts')]: 'b' });
  expect(result).toEqual({ written: [file('a.gen.ts'), file('sub/b.gen.ts')], removed: [] });
  expect(await fs.readFile(file('sub/b.gen.ts'), 'utf8')).toBe('b');
  expect((await fs.readdir(dir, { recursive: true })).sort()).toEqual(['a.gen.ts', 'sub', 'sub/b.gen.ts']);
});

it('leaves a file with the same contents untouched', async () => {
  await fs.writeFile(file('a.gen.ts'), 'a');
  const past = new Date(2000, 0, 1);
  await fs.utimes(file('a.gen.ts'), past, past);

  const result = await writeFiles({ [file('a.gen.ts')]: 'a', [file('b.gen.ts')]: 'b' });
  expect(result.written).toEqual([file('b.gen.ts')]);
  expect((await fs.stat(file('a.gen.ts'))).mtime).toEqual(past);

  expect((await writeFiles({ [file('a.gen.ts')]: 'changed' })).written).toEqual([file('a.gen.ts')]);
  expect(await fs.readFile(file('a.gen.ts'), 'utf8')).toBe('changed');
});

it('removes the generated files below the directory that are no longer written', async () => {
  await fs.mkdir(file('sub'));
  for (const name of ['kept.gen.ts', 'stale.gen.ts', 'sub/stale.gen.ts', 'source.ts'])
    await fs.writeFile(file(name), '');

  const result = await writeFiles({ [file('kept.gen.ts')]: '' }, { clean: { dir, isGenerated } });
  expect(result).toEqual({ written: [], removed: [file('stale.gen.ts'), file('sub/stale.gen.ts')] });
  expect((await fs.readdir(dir, { recursive: true })).sort()).toEqual(['kept.gen.ts', 'source.ts', 'sub']);
});

it('gives the path below the directory to isGenerated and cleans every location', async () => {
  await fs.mkdir(file('a/sub'), { recursive: true });
  await fs.mkdir(file('b'));
  for (const name of ['a/sub/x.ts', 'a/y.ts', 'b/z.ts']) await fs.writeFile(file(name), '');
  const seen: string[] = [];
  const result = await writeFiles(
    {},
    {
      clean: [
        { dir: file('a'), isGenerated: (path) => (seen.push(path), path === 'sub/x.ts') },
        { dir: file('b'), isGenerated: () => true },
      ],
    },
  );
  expect(seen.sort()).toEqual(['sub/x.ts', 'y.ts']);
  expect(result.removed).toEqual([file('a/sub/x.ts'), file('b/z.ts')]);
});

it('compares the paths of written and existing files resolved', async () => {
  await fs.writeFile(file('kept.gen.ts'), '');
  const relative = path.relative(process.cwd(), file('kept.gen.ts'));
  const result = await writeFiles({ [relative]: '' }, { clean: { dir, isGenerated } });
  expect(result).toEqual({ written: [], removed: [] });
});

it('cleans a missing directory without failing', async () => {
  const result = await writeFiles({}, { clean: { dir: file('missing'), isGenerated } });
  expect(result).toEqual({ written: [], removed: [] });
});
