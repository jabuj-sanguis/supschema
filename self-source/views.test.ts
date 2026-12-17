import { expect, it } from 'vitest';
import { S } from '@supschema/common-types';
import { Model, ModelRelation } from '@supschema/model-types';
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

const files = generateViewFilesOutput(modules, views, {
  fileName: (module, view) => `${module}.${view}.gen.ts`,
  importPathGetter: testPathGetter,
});
const file = (path: string) => files.find((f) => f.path === path)?.contents;

it('writes a file per module and view with schemas', () => {
  expect(files.map((f) => f.path)).toEqual([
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
  for (const { path, contents } of files) {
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
  const absolute = generateViewFilesOutput(modules, views, {
    fileName: (module, view) => `/project/src/${module}.${view}.gen.ts`,
    importPathGetter: testPathGetter,
  });
  expect(absolute).toEqual(files.map(({ path, contents }) => ({ path: `/project/src/${path}`, contents })));
});

it('throws for a visible field none of whose fields is visible, with its path', () => {
  const Hidden = S.Object({ phone: S.String().$expose('admin') });
  const Order = Model({ name: 'O', key: ['id'] }, { id: S.Int32().$expose(), contact: S.Array(Hidden).$expose() });
  expect(() => generateViewFilesOutput({ m: { Order } }, { public: [] }, { fileName: (m) => m })).toThrow(
    'Order.contact: visible, but none of its fields is',
  );
});
