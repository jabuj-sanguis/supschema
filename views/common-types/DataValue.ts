// Loaded by the server's schemas for `$expose`: imports neither alloy nor the code generation
import { extend, modifyOpts } from '@supschema/core';
import { DataValue } from '@supschema/common-types/DataValue.js';

declare module '@supschema/common-types/DataValue.js' {
  interface DataValue {
    /** Who may see the field: `true` every view, realms' names the views of these realms. Set through `$expose` only */
    expose?: true | readonly string[];
    /**
     * Returns the field visible in views (`accessView`): without realms in every view, with realms in the views of any
     * of them, e.g. `$expose('admin', 'partner')`. A field without it is the server's only.
     */
    $expose<T extends DataValue>(this: T, ...realms: string[]): T;
  }
}

extend(DataValue, {
  $expose(this: DataValue, ...realms: string[]) {
    return modifyOpts(this, { expose: realms.length ? realms : true });
  },
} as never);
