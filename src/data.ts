import type { Condition } from './suite.ts';

import { cell, key, compare, missing, requireColumns, type Row } from './values.ts';
import { Column } from './column.ts';
export type { Row } from './values.ts';
export interface Batch {
  readonly rows: readonly object[];
  readonly columns: readonly string[];
}
export type Data = Batch | readonly object[];

export function batch(rows: readonly object[], columns?: readonly string[]): Batch {
  return checkedBatch(rows, columns);
}

// File readers validate parsed values in the same pass that discovers the columns.
export function checkedBatch(rows: unknown, columns?: readonly string[]): Batch {
  if (!Array.isArray(rows)) throw new TypeError('Expected an array of records');
  const fields = new Set<string>(columns);
  if (
    columns &&
    (!Array.isArray(columns) ||
      columns.some((c) => typeof c !== 'string' || !c) ||
      fields.size !== columns.length)
  )
    throw new TypeError('Expected distinct column names');
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (row === null || typeof row !== 'object' || Array.isArray(row) || row instanceof Date)
      throw new TypeError('Expected a record at row ' + i);
    for (const key of Object.keys(row)) {
      if (columns && !fields.has(key))
        throw new TypeError('Undeclared column ' + key + ' at row ' + i);
      fields.add(key);
    }
  }
  return { rows, columns: [...fields] };
}

export function fromColumns(columns: Record<string, ArrayLike<unknown>>): Batch {
  const keys = Object.keys(columns);
  const length = keys.length ? columns[keys[0]].length : 0;
  if (!Number.isSafeInteger(length) || length < 0 || keys.some((k) => columns[k].length !== length))
    throw new TypeError('Column lengths must match');
  return batch(
    Array.from({ length }, (_, i) => Object.fromEntries(keys.map((k) => [k, columns[k][i]]))),
    keys,
  );
}

export interface ArrowBatch {
  readonly numRows: number;
  readonly schema: { readonly fields: readonly { readonly name: string }[] };
  readonly columns: readonly { readonly length: number; get(index: number): unknown }[];
}
export function fromArrow(
  input:
    | ArrowBatch
    | {
        readonly schema: ArrowBatch['schema'];
        readonly batches: readonly ArrowBatch[];
        readonly numRows?: number;
      },
): Batch {
  const names = input.schema.fields.map((f) => f.name);
  batch([], names);
  // Start with own data properties, including columns named "__proto__".
  const template = Object.fromEntries(names.map((name) => [name, null]));
  const rows: Row[] = [];
  for (const b of 'batches' in input ? input.batches : [input]) {
    if (
      !Number.isSafeInteger(b.numRows) ||
      b.numRows < 0 ||
      b.columns.length !== names.length ||
      b.schema.fields.length !== names.length ||
      names.some((n, j) => b.schema.fields[j].name !== n || b.columns[j].length !== b.numRows)
    )
      throw new TypeError('Inconsistent Arrow batch');
    for (let i = 0; i < b.numRows; i++) {
      const row: Record<string, unknown> = { ...template };
      for (let j = 0; j < names.length; j++) row[names[j]] = b.columns[j].get(i);
      rows.push(row);
    }
  }
  if (input.numRows !== undefined && rows.length !== input.numRows)
    throw new TypeError('Inconsistent Arrow row count');
  return { rows, columns: names };
}

function predicate(c: Condition, columns: readonly string[]): (row: object) => boolean {
  if ('conditions' in c) {
    const parts = c.conditions.map((x) => predicate(x, columns));
    return c.type === 'and'
      ? (row) => parts.every((f) => f(row))
      : (row) => parts.some((f) => f(row));
  }
  requireColumns(columns, [c.column.name]);
  const value = (row: object) => cell(row, c.column.name);
  if (c.type === 'nullity') return (row) => missing(value(row)) === c.is_null;
  if (c.type === 'column_comparison') requireColumns(columns, [c.other_column.name]);
  if (c.type === 'comparison' && (c.operator === 'IN' || c.operator === 'NOT_IN')) {
    const set = new Set(c.parameter.map(key));
    return (row) => set.has(key(value(row))) === (c.operator === 'IN');
  }
  return (row) => {
    const a = value(row),
      b = c.type === 'comparison' ? c.parameter : cell(row, c.other_column.name);
    switch (c.operator) {
      case '==':
        return key(a) === key(b);
      case '!=':
        return key(a) !== key(b);
      case '<':
        return compare(a, b) < 0;
      case '>':
        return compare(a, b) > 0;
      case '<=':
        return compare(a, b) <= 0;
      case '>=':
        return compare(a, b) >= 0;
      default:
        return false;
    }
  };
}

export class Domain {
  readonly rows: readonly object[];
  readonly columns: readonly string[];
  readonly size: number;
  private readonly indexes?: number[];
  private readonly cache = new Map<string, Column>();
  constructor(input: Batch, condition?: Condition) {
    this.rows = input.rows;
    this.columns = input.columns;
    if (condition) {
      const test = predicate(condition, input.columns);
      this.indexes = [];
      for (let i = 0; i < input.rows.length; i++) if (test(input.rows[i])) this.indexes.push(i);
    }
    this.size = this.indexes?.length ?? this.rows.length;
  }
  sourceIndex(position: number) {
    return this.indexes?.[position] ?? position;
  }
  column(name: string): Column {
    let data = this.cache.get(name);
    if (!data) {
      requireColumns(this.columns, [name]);
      const values = this.indexes
        ? this.indexes.map((i) => cell(this.rows[i], name))
        : this.rows.map((row) => cell(row, name));
      data = new Column(values);
      this.cache.set(name, data);
    }
    return data;
  }
  release(name: string) {
    this.cache.delete(name);
  }
}
