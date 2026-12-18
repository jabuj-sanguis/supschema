# @supschema/vite

Generates files from SupSchema schemas, e.g. the browser's views of `@supschema/views`, before Vite builds or starts its dev server, and again in the dev server whenever a schema changes.

```bash
npm install -D @supschema/vite
```

## 1. Write the generator

A module whose default export is the output of a generator (`{ files, clean }`), or a list of them. The output tells which files to write and which files belong to it, so the files of a removed module are removed too: `generateViewFilesOutput` derives that from the template of the file names.

```typescript
// scripts/generator.ts
import { generateViewFilesOutput } from '@supschema/views';
import { stripDbOptions } from '@supschema/model-types';
import * as models from '../src/models.ts';

export default generateViewFilesOutput(
  // Without what only the database needs, e.g. also `stripDrizzle` of `@supschema/drizzle`
  stripDbOptions({ models }),
  { public: [], admin: ['admin'] },
  // Generated: every `<module>.public.gen.ts` and `<module>.admin.gen.ts` below src/
  { fileName: 'src/{module}.{view}.gen.ts' },
);
```

Formatting, e.g. with Prettier, and headers belong here too: map `files` before exporting them, with top-level await if needed.

## 2. Add the plugin

```typescript
// vite.config.ts
import { defineConfig } from 'vite';
import { supschemaGenerate } from '@supschema/vite';

export default defineConfig({
  plugins: [supschemaGenerate({ entry: './scripts/generator.ts' })],
});
```

- The build waits for the files.
- The dev server generates them when it starts and again when the generator or a file it imports changes, or a file is added to or removed from their directories. A failing run is logged, the server keeps going.
- Every run loads the generator with a fresh module graph, so a changed schema is seen without restarting.
- Only changed files are written: an unchanged file keeps its modification time, so Vite and other watchers don't react to it.

Relative paths, of `entry` and of the generated files, are resolved against Vite's root. To load packages with other resolve conditions, e.g. SupSchema's TypeScript sources in a workspace, pass `noExternal: [/^@supschema\//]` and `conditions: ['supschema-dev']`: Vite loads the packages of `noExternal` itself, every other package is handed to Node, which resolves it with its own conditions.

## Without Vite

`generate` does the same once, e.g. in a script before type checking and tests:

```typescript
import { generate } from '@supschema/vite';

const { written, removed } = await generate({ entry: './scripts/generator.ts' });
```

To write an output without loading a module, pass it to `writeFiles` of `@supschema/codegen-utils/fs.js`: `writeFiles(output.files, output)`.
