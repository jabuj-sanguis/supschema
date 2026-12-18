import { stripOptions } from '@supschema/core';
import { drizzleColumn } from './column.js';

/** Removes the `$drizzle` modifiers and `drizzleTable` from all schemas in a value, e.g. before generating code from them */
export const stripDrizzle = stripOptions([drizzleColumn, 'drizzleTable']);
