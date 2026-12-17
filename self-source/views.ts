import { Schema, SchemaPathGetter } from '@supschema/core';
import type { GeneratedFiles } from '@supschema/codegen-utils/fs.js';
import { DataValue } from '@supschema/common-types/DataValue.js';
import { accessView, isEmptied } from './accessView.js';
import { generateSelfSourceFilesOutput } from './index.js';

export interface ViewFilesOptions {
  /**
   * The path of the file of a module's view with `{module}` and `{view}`, e.g. `src/domain/{module}.{view}.gen.ts`.
   * Also tells the generated files: those in its directory before the first placeholder that match it with one of the
   * views, so the files of a removed module can be removed (`writeFiles`)
   */
  fileName: string;
  importPathGetter?: SchemaPathGetter;
}

interface File {
  path: string;
  contents: string;
}

interface Declaration {
  file: string;
  name: string;
}

/**
 * Writes the views of the exported schemas of every module as source, a file per module and view. `viewRealms` maps
 * a view's name, passed to `fileName`, to the realms whose fields (`$expose(...realms)`) it shows besides the fields
 * with `$expose()`. A view without fields is left out, importing it should fail rather than give `{}`.
 *
 * A schema shared with a narrower view, one whose realms are a subset of this view's, is declared in the narrower
 * view's file and re-exported, never the other way round: the files of a view never import a file of a view that sees
 * more. A file without schemas isn't produced. Writing (`writeFiles` with the output's `clean`), formatting and headers
 * are left to the caller.
 */
export const generateViewFilesOutput = (
  modules: Record<string, Record<string, unknown>>,
  viewRealms: Record<string, readonly string[]>,
  options: ViewFilesOptions,
): GeneratedFiles => {
  const views = Object.entries(viewRealms);
  const fileName = fileNameTemplate(
    options.fileName,
    views.map(([view]) => view),
  );
  const realms = views.map(([, r]) => new Set(r));
  // The exports of every module as the view sees them: [file, [[name, schema]]]
  const viewExports = views.map(([view, shown]) =>
    Object.entries(modules).map(([module, exports]) => {
      const schemas: [string, Schema][] = [];
      for (const [name, value] of Object.entries(exports)) {
        if (!(value instanceof DataValue)) continue;
        const schema = accessView(value, shown, { name });
        if (!isEmptied(value, schema)) schemas.push([name, schema]);
      }
      return [fileName.path(module, view), schemas] as const;
    }),
  );
  // Narrower views first; of views with the same realms the earlier key counts as narrower
  const order = views.map((_, i) => i).sort((a, b) => realms[a]!.size - realms[b]!.size || a - b);
  const isNarrower = (a: number, b: number) =>
    [...realms[a]!].every((r) => realms[b]!.has(r)) && (realms[a]!.size < realms[b]!.size || a <= b);

  const output = views.flatMap((_, current): File[] => {
    // A render of this view's files and the narrower views' files they may import from. A schema is declared once
    // in it: by the narrowest view having it, which declares it in its own render too
    const declarations = new Map<Schema, Declaration>();
    const files: Record<string, Record<string, Schema>> = {};
    const reexports = new Map<string, Map<string, string[]>>();
    for (const i of order.filter((i) => isNarrower(i, current))) {
      for (const [file, schemas] of viewExports[i]!) {
        for (const [name, schema] of schemas) {
          const declaration = declarations.get(schema);
          if (!declaration) {
            declarations.set(schema, { file, name });
            (files[file] ??= {})[name] = schema;
          } else if (i === current) {
            const byFile = reexports.get(file) ?? new Map<string, string[]>();
            reexports.set(file, byFile);
            const names = byFile.get(declaration.file) ?? [];
            byFile.set(declaration.file, names);
            names.push(declaration.name === name ? name : `${declaration.name} as ${name}`);
          }
        }
      }
    }

    // alloy writes paths relative to its output, e.g. without the leading `/` of an absolute path: rendered below
    // the files' common directory and back
    const base = commonDirectory(Object.keys(files));
    const below = Object.fromEntries(
      Object.entries(files).map(([file, schemas]) => [file.slice(base.length), schemas]),
    );
    const rendered = new Map(
      collectFiles(generateSelfSourceFilesOutput(below, options.importPathGetter)).map((f) => [
        base + f.path,
        f.contents,
      ]),
    );
    return viewExports[current]!.flatMap(([file]) => {
      const own = file in files ? rendered.get(file) : undefined;
      const exports = [...(reexports.get(file) ?? [])].map(([from, names]) =>
        from === file
          ? `export { ${names.join(', ')} };`
          : `export { ${names.join(', ')} } from "${importSpecifier(file, from)}";`,
      );
      if (!own && !exports.length) return [];
      return [{ path: file, contents: [...exports, ...(own ? [own] : [])].join('\n') + (own ? '' : '\n') }];
    });
  });
  return { files: Object.fromEntries(output.map((f) => [f.path, f.contents])), clean: fileName.clean };
};

interface OutputNode {
  path: string;
  contents?: unknown;
}

const collectFiles = (node: OutputNode): File[] =>
  typeof node.contents === 'string'
    ? [{ path: node.path, contents: node.contents }]
    : Array.isArray(node.contents)
      ? node.contents.flatMap(collectFiles)
      : [];

/** The longest directory all the paths are in, with a trailing `/`, or `''` */
const commonDirectory = (paths: string[]) => {
  const dirs = paths.map((path) => path.split('/').slice(0, -1));
  const common = dirs[0] ?? [];
  let length = 0;
  while (length < common.length && dirs.every((dir) => dir[length] === common[length])) length++;
  return length ? common.slice(0, length).join('/') + '/' : '';
};

/** The relative path of `to` from `from`'s directory, with the extension of the emitted JavaScript */
const importSpecifier = (from: string, to: string) => {
  const fromDir = from.split('/').slice(0, -1);
  const target = to.split('/');
  let common = 0;
  while (common < fromDir.length && common < target.length - 1 && fromDir[common] === target[common]) common++;
  const path = [...fromDir.slice(common).map(() => '..'), ...target.slice(common)].join('/');
  return (path.startsWith('.') ? path : `./${path}`).replace(/\.([mc]?)tsx?$/, '.$1js');
};

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The paths of a template with `{module}` and `{view}`, and which files below its directory are of it */
const fileNameTemplate = (template: string, views: string[]) => {
  for (const placeholder of ['{module}', '{view}']) {
    if (!template.includes(placeholder)) throw new Error(`fileName ${template}: ${placeholder} missing`);
  }
  const first = template.search(/\{(module|view)\}/);
  const slash = template.lastIndexOf('/', first);
  const below = template.slice(slash + 1);
  const pattern = below
    .split(/(\{module\}|\{view\})/)
    .map((part) =>
      part === '{module}' ? '.+' : part === '{view}' ? `(?:${views.map(escapeRegExp).join('|')})` : escapeRegExp(part),
    )
    .join('');
  const matcher = new RegExp(`^${pattern}$`);
  return {
    path: (module: string, view: string) => template.replaceAll('{module}', module).replaceAll('{view}', view),
    clean: { dir: slash < 0 ? '.' : template.slice(0, slash), isGenerated: (path: string) => matcher.test(path) },
  };
};
