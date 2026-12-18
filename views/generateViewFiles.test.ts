import { expect, it } from 'vitest';
import { S } from '@supschema/common-types';
import { Model, ModelRelation, stripDbOptions } from '@supschema/model-types';
import { testPathGetter } from '@supschema/core/testUtils.js';
import { generateViewFilesOutput } from './index.js';

const TransportStatus = S.Enum({ requested: {}, done: {} });
const Driver = S.Object({ name: S.String().$expose(), phone: S.String().$expose('admin') });
const TransportOrder = Model(
  { name: 'TransportOrders', key: ['id'] },
  {
    internal: S.String(),
    id: S.Int32().$expose(),
    status: TransportStatus.$expose(),
    driver: S.Nullable(Driver).$expose(),
    decidedBy: S.Nullable(S.String()).$expose('admin'),
  },
);
const Request = Model(
  { name: 'Requests', key: ['id'] },
  { id: S.Int32().$expose(), transportId: S.Int32().$expose(), status: TransportStatus.$expose('partner') },
);
const Secret = Model({ name: 'Secrets', key: ['id'] }, { id: S.Int32() });

const modules = {
  transport: {
    TransportStatus,
    TransportOrder,
    // The same schema under another name
    Status: TransportStatus,
    Driver,
    Secret,
    TransportRequest: ModelRelation(TransportOrder, 'requests', ['id'], Request, 'transport', ['transportId']),
    notASchema: 1,
  },
  'requests/request': { Request, RequestStatus: TransportStatus },
  secret: { Secret },
};
const views = { public: [], admin: ['admin'], partner: ['partner'] };

const { files, clean } = generateViewFilesOutput(stripDbOptions(modules), views, {
  fileName: '{module}.{view}.gen.ts',
  importPathGetter: testPathGetter,
});
const file = (path: string) => files[path];

it('writes a file per module and view with schemas', () => {
  expect(Object.keys(files)).toEqual([
    'transport.public.gen.ts',
    'requests/request.public.gen.ts',
    'transport.admin.gen.ts',
    'requests/request.admin.gen.ts',
    'transport.partner.gen.ts',
    'requests/request.partner.gen.ts',
  ]);
});

it('declares the view of the realms, without empty views and schemas other than data values', () => {
  expect(file('transport.public.gen.ts')).toBe(`export { TransportStatus as Status };
import Enum from "@supschema/common-types/Enum";
import Object from "@supschema/common-types/object/Object";
import String from "@supschema/common-types/String";
import Int32 from "@supschema/common-types/numeric/integer/Int32";
import Nullable from "@supschema/common-types/Nullable";

export const TransportStatus = Enum(
  {
    requested: {},
    done: {},
  },
  {}
);
export const Driver = Object(
  {
    name: String(),
  },
  {}
);
export const TransportOrder = Object(
  {
    id: Int32(),
    status: TransportStatus,
    driver: Nullable(Driver, {}),
  },
  {}
);
`);
});

it('re-exports a view shared with a narrower view from its file, never the other way round', () => {
  const admin = file('transport.admin.gen.ts')!;
  expect(admin).toMatch(
    /^export \{ TransportStatus, TransportStatus as Status \} from "\.\/transport\.public\.gen\.js";\n/,
  );
  // A schema of the narrower view inside a schema of its own is imported
  expect(admin).toContain('import { TransportStatus } from "./transport.public.gen.js";');
  expect(admin).toContain('export const TransportOrder = Object(');
  expect(admin).toContain('decidedBy: Nullable(String(), {}),');
  expect(admin).toContain('phone: String(),');
  expect(file('requests/request.admin.gen.ts')).toBe(`export { Request } from "./request.public.gen.js";
export { TransportStatus as RequestStatus } from "../transport.public.gen.js";
`);
  // A view never imports a file of a view that sees more, or of a view of other realms
  for (const [path, contents] of Object.entries(files)) {
    if (path.includes('.public.')) expect(contents).not.toMatch(/admin|partner/);
    if (path.includes('.admin.')) expect(contents).not.toMatch(/partner/);
    if (path.includes('.partner.')) expect(contents).not.toMatch(/admin/);
  }
});

it('writes a file of re-exports only when every view is shared', () => {
  expect(file('transport.partner.gen.ts')).toBe(
    'export { TransportStatus, TransportOrder, TransportStatus as Status, Driver } from "./transport.public.gen.js";\n',
  );
  expect(file('requests/request.partner.gen.ts'))
    .toBe(`export { TransportStatus as RequestStatus } from "../transport.public.gen.js";
import Object from "@supschema/common-types/object/Object";
import Int32 from "@supschema/common-types/numeric/integer/Int32";
import { TransportStatus } from "../transport.public.gen.js";

export const Request = Object(
  {
    id: Int32(),
    transportId: Int32(),
    status: TransportStatus,
  },
  {}
);
`);
});

it('writes the same files for absolute paths', () => {
  const absolute = generateViewFilesOutput(stripDbOptions(modules), views, {
    fileName: '/project/src/{module}.{view}.gen.ts',
    importPathGetter: testPathGetter,
  });
  expect(absolute.files).toEqual(
    Object.fromEntries(Object.entries(files).map(([path, contents]) => [`/project/src/${path}`, contents])),
  );
  expect(absolute.clean!.dir).toBe('/project/src');
});

it("writes the schemas with their options, throws for options that can't be written", () => {
  const Order = Model({ name: 'Orders', key: ['id'] }, { id: S.Int32().$expose(), secret: S.String() });
  const { files } = generateViewFilesOutput({ m: { Order } }, { public: [] }, { fileName: '{module}.{view}.ts' });
  expect(files['m.public.ts']).toContain(`export const Order = Model(
  {
    name: "Orders",
    key: ["id"],
  },
  {
    id: Int32(),
  }
);`);

  const withFunction = Model({ name: 'F', key: ['id'], check: () => true } as never, { id: S.Int32().$expose() });
  expect(() =>
    generateViewFilesOutput({ m: { F: withFunction } }, { public: [] }, { fileName: '{module}.{view}.ts' }),
  ).toThrow("F.check: a function can't be serialized");
});

it('throws for a visible field none of whose fields is visible, with its path', () => {
  const Hidden = S.Object({ phone: S.String().$expose('admin') });
  const Order = Model({ name: 'O', key: ['id'] }, { id: S.Int32().$expose(), contact: S.Array(Hidden).$expose() });
  expect(() => generateViewFilesOutput({ m: { Order } }, { public: [] }, { fileName: '{module}.{view}.ts' })).toThrow(
    'Order.contact: visible, but none of its fields is',
  );
});

it('tells the generated files by the template of their names', () => {
  expect(clean!.dir).toBe('.');
  for (const path of ['transport.public.gen.ts', 'requests/request.admin.gen.ts', 'removed.partner.gen.ts']) {
    expect(clean!.isGenerated(path)).toBe(true);
  }
  for (const path of ['transport.ts', 'transport.other.gen.ts', 'transport.public.ts', '.public.gen.ts']) {
    expect(clean!.isGenerated(path)).toBe(false);
  }

  const { files, clean: nested } = generateViewFilesOutput(
    { transport: { TransportStatus } },
    { public: [] },
    {
      fileName: 'src/views/{view}/{module}.ts',
    },
  );
  expect(Object.keys(files)).toEqual(['src/views/public/transport.ts']);
  expect(nested!.dir).toBe('src/views');
  expect(nested!.isGenerated('public/requests/request.ts')).toBe(true);
  expect(nested!.isGenerated('admin/request.ts')).toBe(false);
});

it('needs both placeholders in the file name', () => {
  expect(() => generateViewFilesOutput({}, { public: [] }, { fileName: 'src/{module}.ts' })).toThrow(
    'fileName src/{module}.ts: {view} missing',
  );
});
