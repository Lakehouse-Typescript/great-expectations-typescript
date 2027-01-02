import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { parse } from 'csv-parse/sync';
import { batch, checkedBatch, type Batch } from './data.ts';
import { parseSuite } from './suite.ts';

export type InputFormat = 'json' | 'jsonl' | 'csv' | 'parquet';
export interface FileOptions {
  format?: InputFormat;
  inferTypes?: boolean;
}
function infer(value: string) {
  if (value === 'true' || value === 'false') return value === 'true';
  if (/^-?(0|[1-9]\d*)(\.\d+)?([Ee][+-]?\d+)?$/.test(value)) {
    const n = Number(value);
    if (Number.isFinite(n) && (!Number.isInteger(n) || Number.isSafeInteger(n))) return n;
  }
  return value;
}
export function parseCsv(text: string, options: Pick<FileOptions, 'inferTypes'> = {}): Batch {
  const records: string[][] = parse(text, { bom: true, skip_empty_lines: true });
  const [columns, ...values] = records;
  if (!columns) throw new Error('Expected a CSV header');
  return batch(
    values.map((row) =>
      Object.fromEntries(
        row.map((v, i) => [columns[i], v === '' ? null : options.inferTypes ? infer(v) : v]),
      ),
    ),
    columns,
  );
}
/** JSON data with exact integers for values outside the safe number range. */
export type DataJson =
  | null
  | boolean
  | number
  | bigint
  | string
  | DataJson[]
  | { [key: string]: DataJson };

// Recover integer tokens before two neighboring 64-bit IDs round to the same number.
export function parseDataJson(text: string): DataJson {
  return JSON.parse(text, (_key: string, value: unknown, context?: { source?: string }) => {
    if (typeof value !== 'number' || Number.isSafeInteger(value)) return value;
    const source = context?.source;
    if (source && /^-?\d+$/.test(source)) return BigInt(source);
    if (!Number.isFinite(value)) throw new RangeError('JSON number exceeds numeric range');
    return value;
  });
}
export function parseJsonLines(text: string): Batch {
  const rows: DataJson[] = [];
  for (const [index, line] of text.split(/\r?\n/).entries()) {
    if (!line.trim()) continue;
    try {
      rows.push(parseDataJson(line));
    } catch {
      throw new Error('Invalid JSON on line ' + (index + 1));
    }
  }
  return checkedBatch(rows);
}
async function stdin() {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks);
}
export async function readData(path: string, options: FileOptions = {}): Promise<Batch> {
  const extension = extname(path).slice(1).toLowerCase();
  const format =
    options.format ?? (path === '-' ? 'json' : extension === 'ndjson' ? 'jsonl' : extension);
  if (!['json', 'jsonl', 'csv', 'parquet'].includes(format))
    throw new Error('Choose json, jsonl, csv or parquet for ' + path);
  const bytes = path === '-' ? await stdin() : await readFile(path);
  if (format === 'parquet') {
    const { readParquet, readParquetLayout } = await import('parquet-typescript');
    const rows = await readParquet(bytes);
    const names = (await readParquetLayout(bytes)).tree.children.map((n) => n.element.name);
    return batch(rows, names);
  }
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  if (format === 'csv') return parseCsv(text, options);
  if (format === 'jsonl') return parseJsonLines(text);
  return checkedBatch(parseDataJson(text));
}
export async function readSuite(path: string) {
  return parseSuite(parseDataJson((await readFile(path, 'utf8')).replace(/^\uFEFF/, '')));
}
