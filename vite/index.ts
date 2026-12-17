import path from 'node:path';
import { runnerImport, type Logger, type Plugin } from 'vite';
import {
  writeFiles,
  type GeneratedFiles,
  type GeneratedFilesLocation,
  type WriteFilesResult,
} from '@supschema/codegen-utils/fs.js';

export interface GenerateOptions {
  /**
   * The module that renders the files: its default export is the output of a generator or a list of them
   * (`GeneratedFiles`, e.g. of `generateViewFilesOutput`), e.g. with top-level await. Loaded by Vite, TypeScript
   * included, with a fresh module graph each time.
   */
  entry: string;
  /** What relative paths (`entry`, the files and their directories) are resolved against. Default: the current directory */
  root?: string;
  /**
   * Packages Vite loads itself, resolved with `conditions`, instead of handing them to Node, e.g. `[/^@supschema\//]`
   * with `conditions: ['supschema-dev']` for SupSchema's TypeScript sources
   */
  noExternal?: (string | RegExp)[];
  /** Resolve conditions besides Node's for the modules Vite loads: `entry`, the files it imports and `noExternal` */
  conditions?: string[];
}

export interface GenerateResult extends WriteFilesResult {
  /** The files `entry` loaded besides itself: changing one changes the files */
  dependencies: string[];
  /** Where the outputs' generated files are, their directories resolved */
  clean: GeneratedFilesLocation[];
}

/** Renders the files of `entry`, writes the changed ones and removes the stale ones (`writeFiles`) */
export const generate = async ({
  entry,
  root = process.cwd(),
  noExternal,
  conditions,
}: GenerateOptions): Promise<GenerateResult> => {
  const resolve = (file: string) => path.resolve(root, file);
  const { module, dependencies } = await runnerImport<{ default: GeneratedFiles | GeneratedFiles[] }>(
    resolve(entry),
    // runnerImport loads it in its environment `inline`, the top-level resolve options don't apply there
    { environments: { inline: { resolve: { conditions, noExternal } } } },
  );
  const outputs = [module.default].flat();
  const files: Record<string, string> = {};
  for (const output of outputs) {
    for (const [file, contents] of Object.entries(output.files)) {
      if (resolve(file) in files) throw new Error(`${file} is generated more than once`);
      files[resolve(file)] = contents;
    }
  }
  const clean = outputs.flatMap((output) =>
    output.clean ? [{ ...output.clean, dir: resolve(output.clean.dir) }] : [],
  );
  return { ...(await writeFiles(files, { clean })), dependencies, clean };
};

/**
 * Generates the files of `entry` (`generate`) before the build and the dev server start, and again in the dev server
 * whenever `entry` or a file it loads changes, or a file is added to or removed from their directories. Relative paths
 * are resolved against Vite's root.
 */
export const supschemaGenerate = (options: GenerateOptions): Plugin => {
  let root: string;
  let logger: Logger;
  let serve = false;
  /** Of the last run: `entry` and its dependencies */
  let sources = new Set<string>();
  let directories = new Set<string>();
  let clean: GeneratedFilesLocation[] = [];
  const isGenerated = (file: string) =>
    clean.some(({ dir, isGenerated }) => {
      const below = path.relative(dir, file);
      return !below.startsWith('..') && !path.isAbsolute(below) && isGenerated(below.split(path.sep).join('/'));
    });
  let onSources: ((files: string[]) => void) | undefined;

  const runOnce = async () => {
    try {
      const result = await generate({ ...options, root: options.root ?? root });
      sources = new Set([path.resolve(options.root ?? root, options.entry), ...result.dependencies]);
      directories = new Set([...sources].map((file) => path.dirname(file)));
      clean = result.clean;
      onSources?.([...sources]);
      const changed = [...result.written, ...result.removed].map((file) => path.relative(root, file));
      if (changed.length) logger.info(`supschema: generated ${changed.join(', ')}`, { timestamp: true });
    } catch (error) {
      if (!serve) throw error;
      logger.error(`supschema: generating failed: ${(error as Error).stack ?? String(error)}`, { timestamp: true });
    }
  };

  // One run at a time: changes during a run cause one more after it
  let running: Promise<void> | undefined;
  let again = false;
  const run = () => {
    if (running) {
      again = true;
      return running;
    }
    running = (async () => {
      try {
        do {
          again = false;
          await runOnce();
        } while (again);
      } finally {
        running = undefined;
      }
    })();
    return running;
  };

  // Once for every environment (client, SSR and others)
  let first: Promise<void> | undefined;
  return {
    name: 'supschema:generate',
    configResolved(config) {
      root = config.root;
      logger = config.logger;
      serve = config.command === 'serve';
    },
    async buildStart() {
      await (first ??= run());
    },
    configureServer(server) {
      onSources = (files) => server.watcher.add(files);
      server.watcher.on('change', (file) => {
        if (sources.has(path.resolve(file))) void run();
      });
      for (const event of ['add', 'unlink'] as const) {
        server.watcher.on(event, (file) => {
          if (directories.has(path.dirname(path.resolve(file))) && !isGenerated(path.resolve(file))) void run();
        });
      }
    },
  };
};
