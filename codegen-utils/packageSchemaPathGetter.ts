import { readFileSync, realpathSync } from 'node:fs';
import { findPackageJSON } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { exports as resolveExports } from 'resolve.exports';
import type { SchemaPathGetter } from '@supschema/core';

export interface PackageSchemaPathGetterOptions {
  /** Directory of the generated files: its package's dependencies give the import names, its own files are imported relatively to it */
  from: string | URL;
  /** Export conditions the generated files are resolved with, e.g. `['development']` */
  conditions?: string[];
}

interface PackageJson {
  name: string;
  exports?: unknown;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
}

const readJson = (file: string): PackageJson => JSON.parse(readFileSync(file, 'utf8'));

/**
 * Imports a schema type by the package name the generated files' package uses for it, e.g. an alias, and by a subpath
 * of its `exports`. Types of the generated files' own package are imported relatively.
 */
export const packageSchemaPathGetter = ({
  from,
  conditions = [],
}: PackageSchemaPathGetterOptions): SchemaPathGetter => {
  const fromDir = from instanceof URL ? fileURLToPath(from) : path.resolve(from);
  const fromUrl = pathToFileURL(path.join(fromDir, path.sep)).href;
  const foundOwn = findPackageJSON(fromUrl);
  if (!foundOwn) throw new Error(`${fromDir}: no package.json found`);
  const ownJson = realpathSync(foundOwn);

  // The names the package imports its dependencies by, keyed by their package.json
  const own = readJson(ownJson);
  const names = new Map<string, string>();
  const dependencies = {
    ...own.optionalDependencies,
    ...own.peerDependencies,
    ...own.devDependencies,
    ...own.dependencies,
  };
  for (const name of Object.keys(dependencies)) {
    // Through the links of package managers, e.g. of pnpm, to the package's own directory
    let json: string | undefined;
    try {
      json = findPackageJSON(name, fromUrl);
    } catch {
      continue; // Not installed, e.g. an optional dependency
    }
    if (json) names.set(realpathSync(json), name);
  }

  return (importMeta) => {
    const file = fileURLToPath(importMeta.url);
    const found = findPackageJSON(importMeta.url);
    if (!found) throw new Error(`${file}: no package.json found`);
    const json = realpathSync(found);
    if (json === ownJson) {
      const relative = path.relative(fromDir, file).split(path.sep).join('/');
      return relative.startsWith('../') ? relative : `./${relative}`;
    }
    const pkg = readJson(json);
    const subpath = path.relative(path.dirname(json), file).split(path.sep).join('/');
    return (names.get(json) ?? pkg.name) + exportedSubpath(pkg, subpath, conditions);
  };
};

/** The subpath of `exports` that resolves to the file, `''` for the package's root */
const exportedSubpath = (pkg: PackageJson, subpath: string, conditions: string[]) => {
  if (!pkg.exports) return `/${subpath}`;
  // Candidates: the root, then the file's path without its leading directories, e.g. `dist/a/b.js`, `a/b.js`, `b.js`
  const parts = subpath.split('/');
  const candidates = ['.', ...parts.map((_, i) => `./${parts.slice(i).join('/')}`)];
  for (const candidate of candidates) {
    let targets: string[] | void;
    try {
      targets = resolveExports(pkg, candidate, { conditions });
    } catch {
      continue;
    }
    if (targets?.some((target) => path.posix.normalize(target) === subpath)) return candidate.slice(1);
  }
  throw new Error(
    `${pkg.name}: ${subpath} isn't exported${conditions.length ? ` for [${conditions.join(', ')}]` : ''}`,
  );
};
