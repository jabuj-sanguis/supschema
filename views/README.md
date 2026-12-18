# @supschema/views

Views of schemas per realm, e.g. what a browser of a partner may see, and their source for the browser.

```bash
npm install @supschema/views
```

## Mark the fields

A field without `$expose` is the server's only. `$expose()` shows it in every view, `$expose(...realms)` in the views of any of these realms. Import the extension where the schemas are defined, it doesn't load the code generation:

```typescript
import '@supschema/views/common-types/DataValue.js';

const Order = Model(
  { name: 'Orders', key: ['id'] },
  {
    id: S.Int32().$expose(),
    status: Status.$expose(),
    decidedBy: S.Nullable(S.String()).$expose('admin'),
    internalNote: S.String(),
  },
);
```

`$expose` goes on the field, or on the inner schema of its `Nullable` or `Optional`, once.

## Views

`accessView(schema, realms)` returns the schema as the view of these realms sees it: objects keep their visible fields, also objects inside a visible field, and `expose` is removed. The same schema and realms always give the same object, and a view equal to the view of other realms is that view.

## Generate the browser's files

```typescript
import { generateViewFilesOutput } from '@supschema/views';
import { writeFiles } from '@supschema/codegen-utils/fs.js';
import { packageSchemaPathGetter } from '@supschema/codegen-utils/packageSchemaPathGetter.js';
import { stripDbOptions } from '@supschema/model-types';
import { stripDrizzle } from '@supschema/drizzle';
import * as orders from './orders.ts';

const output = generateViewFilesOutput(
  stripDbOptions(stripDrizzle({ orders })),
  { public: [], admin: ['admin'] },
  {
    fileName: 'src/{module}.{view}.gen.ts',
    // Imports types by the names this package depends on them, e.g. aliases, and its own types relatively
    importPathGetter: packageSchemaPathGetter({ from: 'src' }),
  },
);
await writeFiles(output.files, { clean: output.clean });
```

- A file per module and view, with the views of the module's exported schemas. The other exports are left out.
- A schema a narrower view, one of fewer realms, shows the same is declared in its file and imported, never the other way round.
- The schemas are written with their options. Remove the ones only the server needs before, with the helpers of their packages: `stripDbOptions` makes a `Model` a plain `Object` and removes `Unique`, `AutoIncrement` and the database names, `stripDrizzle` the drizzle options. Options that can't be written, e.g. functions, throw.
- `@supschema/vite` runs the generator before Vite builds and when a schema changes.
