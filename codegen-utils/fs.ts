import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

/** Where a generator writes and which files there are its own, e.g. derived from the template of their names */
export interface GeneratedFilesLocation {
  dir: string;
  /** Gets the file's path below `dir`, with `/` */
  isGenerated: (path: string) => boolean;
}

/** A generator's output: its files and what of an earlier output may be left to remove */
export interface GeneratedFiles {
  files: Record<string, string>;
  clean?: GeneratedFilesLocation;
}

export interface WriteFilesOptions {
  /** Remove the generated files below `dir` that aren't written anymore, e.g. of a removed source */
  clean?: GeneratedFilesLocation | readonly GeneratedFilesLocation[];
}

export interface WriteFilesResult {
  /** The files whose contents changed, as given */
  written: string[];
  removed: string[];
}

const readIfExists = (file: string) =>
  fs.readFile(file, 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  });

/**
 * Writes the files whose contents changed, creating their directories: an unchanged file keeps its modification time,
 * so watchers (Vite, tsc, Vitest) don't react to it. A file is replaced whole, never seen half written by another
 * process reading it meanwhile.
 */
export const writeFiles = async (
  files: Record<string, string>,
  options: WriteFilesOptions = {},
): Promise<WriteFilesResult> => {
  const written = await Promise.all(
    Object.entries(files).map(async ([file, contents]) => {
      if ((await readIfExists(file)) === contents) return [];
      await fs.mkdir(path.dirname(file), { recursive: true });
      const temporary = `${file}.${randomUUID()}.tmp`;
      await fs.writeFile(temporary, contents);
      await fs.rename(temporary, file);
      return [file];
    }),
  );

  const removed: string[] = [];
  const wanted = new Set(Object.keys(files).map((file) => path.resolve(file)));
  for (const { dir, isGenerated } of [options.clean ?? []].flat()) {
    const entries = await fs.readdir(dir, { recursive: true, withFileTypes: true }).catch((error) => {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    });
    for (const entry of entries) {
      const file = path.join(entry.parentPath, entry.name);
      if (!entry.isFile() || wanted.has(path.resolve(file))) continue;
      if (!isGenerated(path.relative(dir, file).split(path.sep).join('/'))) continue;
      // force: a parallel run may have removed it
      await fs.rm(file, { force: true });
      removed.push(file);
    }
  }
  return { written: written.flat(), removed };
};
