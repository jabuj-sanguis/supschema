import {
  extractOptionsModification,
  getSchemaType,
  nodeModulesSchemaPathGetter,
  Schema,
  SchemaPathGetter,
} from '@supschema/core';
import {
  Children,
  render,
  stc,
  createContext,
  useContext,
  ReferenceOrContent,
  refkey,
  writeOutput,
} from '@alloy-js/core';
import { Output, SourceDirectory, StatementList } from '@alloy-js/core/stc';
import * as ts from '@alloy-js/typescript/stc';
import { assertSerializable } from '@supschema/core/utils.js';
import { importRef } from '@supschema/codegen-utils/alloy-js-typescript.js';

export const ImportPathGetterContext = createContext<SchemaPathGetter>();

type WrittenForm =
  | { original: Schema; options: Record<string, unknown>; args?: undefined }
  | { original?: undefined; options?: undefined; args: unknown[] };

/** Writes the schema either as `modifyOpts` of its original or as a call of its type */
const writtenForm = (schema: Schema): WrittenForm => {
  const modification = extractOptionsModification(schema);
  if (modification) return { original: modification.originalSchema, options: modification.options };
  return { args: getSchemaType(schema).getConstructorArgs({ ...schema } as never) };
};

/** Primitive values that can be written as source */
const isWritablePrimitive = (value: unknown) => typeof value !== 'symbol';

/** Source code of a value */
export const SelfSourceValue = stc(({ value, declaration }: { value: unknown; declaration?: boolean }): Children => {
  if (typeof value !== 'object' || value === null) return ts.ValueExpression({ jsValue: value });

  let children: Children;
  if (value instanceof Schema) {
    const form = writtenForm(value);
    if (form.original) {
      children = Object.keys(form.options).length
        ? ts.FunctionCallExpression({
            target: importRef('@supschema/core', 'modifyOpts' satisfies keyof typeof import('@supschema/core')),
            args: [form.original, form.options].map((a) => SelfSourceValue({ value: a })),
          })
        : SelfSourceValue({ value: form.original });
    } else {
      const importPathGetter = useContext(ImportPathGetterContext) ?? nodeModulesSchemaPathGetter;
      children = ts.FunctionCallExpression({
        target: importRef(importPathGetter(getSchemaType(value).importMeta)),
        args: form.args.map((a) => SelfSourceValue({ value: a })),
      });
    }
  } else if (Array.isArray(value)) {
    children = ts.ValueExpression({
      jsValue: value.map((i) => SelfSourceValue({ value: i })),
    });
  } else {
    children = ts.ObjectExpression({
      jsValue: Object.fromEntries(Object.entries(value).map(([k, v]) => [k, SelfSourceValue({ value: v })])),
    });
  }

  return declaration ? children : ReferenceOrContent({ refkey: refkey(value), children });
});

/** The schemas declared in the file that the value refers to, as written by `SelfSourceValue` */
const collectReferences = (value: unknown, declared: Set<unknown>, found: Set<Schema>, root = true) => {
  if (typeof value !== 'object' || value === null) return;
  if (value instanceof Schema) {
    if (!root && declared.has(value)) {
      found.add(value);
      return;
    }
    const form = writtenForm(value);
    for (const part of form.original ? [form.original, form.options] : form.args)
      collectReferences(part, declared, found, false);
  } else for (const item of Object.values(value)) collectReferences(item, declared, found, false);
};

/** A schema after the ones of the same file it refers to: a `const` can't be used before its declaration */
const declarationOrder = (schemas: Record<string, Schema>) => {
  const entries = Object.entries(schemas);
  const declared = new Set<unknown>(Object.values(schemas));
  const ordered: [string, Schema][] = [];
  const visited = new Set<Schema>();
  const visit = (schema: Schema) => {
    if (visited.has(schema)) return;
    visited.add(schema);
    const references = new Set<Schema>();
    collectReferences(schema, declared, references);
    for (const reference of references) visit(reference);
    for (const entry of entries) if (entry[1] === schema) ordered.push(entry);
  };
  for (const [, schema] of entries) visit(schema);
  return ordered;
};

const SelfSourceFile = (path: string, schemas: Record<string, Schema>) =>
  ts.SourceFile({ path }).children(
    StatementList({
      children: declarationOrder(schemas).map(([name, s]) =>
        ts.VarDeclaration({
          export: true,
          name,
          refkey: refkey(s),
          initializer: SelfSourceValue({ value: s, declaration: true }),
        }),
      ),
    }),
  );

/** Generates a source file per path that exports the given schemas; throws for values that can't be written */
export const generateSelfSourceFilesOutput = (
  files: Record<string, Record<string, Schema>>,
  importPathGetter?: SchemaPathGetter,
) => {
  for (const schemas of Object.values(files)) {
    for (const [name, schema] of Object.entries(schemas)) assertSerializable(schema, name, isWritablePrimitive);
  }
  // A file in its directory: imports between files are relative to the directory
  const byDirectory = new Map<string, [string, Record<string, Schema>][]>();
  for (const [path, schemas] of Object.entries(files)) {
    const slash = path.lastIndexOf('/');
    const dir = slash === -1 ? '' : path.slice(0, slash);
    byDirectory.set(dir, [...(byDirectory.get(dir) ?? []), [path.slice(slash + 1), schemas]]);
  }
  return render(
    ImportPathGetterContext.ProviderStc({ value: importPathGetter }).children(
      Output().children(
        [...byDirectory].map(([dir, dirFiles]) => {
          const sourceFiles = dirFiles.map(([name, schemas]) => SelfSourceFile(name, schemas));
          return dir ? SourceDirectory({ path: dir }).children(sourceFiles) : sourceFiles;
        }),
      ),
    ),
  );
};

export const generateSelfSourceFiles = (
  files: Record<string, Record<string, Schema>>,
  importPathGetter?: SchemaPathGetter,
) => writeOutput(generateSelfSourceFilesOutput(files, importPathGetter));
