#!/usr/bin/env node
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { checkedBatch } from './data.ts';
import { parseDataJson, readData, readSuite, type DataJson, type InputFormat } from './node.ts';
import {
  expectationTypes,
  validate,
  renderText,
  renderHtml,
  toJson,
  type QueryResults,
  type ResultFormat,
} from './index.ts';

const usage = `Usage:
  gx-ts validate SUITE.json DATA [options]
  gx-ts list

DATA accepts .json, .jsonl, .ndjson, .csv, .parquet or - for stdin.
  --input FORMAT        json, jsonl, csv or parquet
  --infer-types         Parse CSV booleans and numeric values
  --queries FILE        Saved base and comparison query results in JSON
  --table NAME=FILE     Load a comparison table (repeatable)
  --parameters JSON     Supply suite parameters as a JSON object
  --result-format MODE  BOOLEAN_ONLY, BASIC, SUMMARY (default), COMPLETE
  --limit N             Partial sample size (default 20)
  --index COLUMN        Identify rows by this column (repeatable)
  --hide-values         Omit unexpected values
  --failures-only       Show failed checks and overall statistics
  --json                Print JSON
  --html                Print a standalone HTML report
  -h, --help            Show this help
  --version             Print the installed version

Example:
  gx-ts validate examples/orders.suite.json examples/orders.json --json

Exit codes: 0 passed, 1 expectation failed, 2 input or execution error.`;

function savedResults(text: string): QueryResults {
  function entries(value: DataJson) {
    if (!value || typeof value !== 'object' || Array.isArray(value))
      throw new TypeError('Expected a query result map in --queries');
    return Object.entries(value);
  }
  function tables(value: DataJson) {
    return Object.fromEntries(
      entries(value).map(([name, data]) => {
        if (Array.isArray(data)) return [name, checkedBatch(data)] as const;
        if (
          !data ||
          typeof data !== 'object' ||
          !Array.isArray(data.columns) ||
          !data.columns.every((column) => typeof column === 'string')
        )
          throw new TypeError('Expected rows or a batch for query ' + name);
        return [name, checkedBatch(data.rows, data.columns)] as const;
      }),
    );
  }
  const input = parseDataJson(text);
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw new TypeError('Expected a JSON object for --queries');
  return {
    base: tables(input.base),
    comparisons: Object.fromEntries(
      entries(input.comparisons).map(([key, data]) => [key, tables(data)] as const),
    ),
  };
}

async function main() {
  if (process.argv.length === 3 && process.argv[2] === '--version') {
    const { version } = createRequire(import.meta.url)('../package.json') as { version: string };
    console.log(version);
    return 0;
  }
  const { positionals, values: v } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: 'boolean', short: 'h' },
      json: { type: 'boolean' },
      html: { type: 'boolean' },
      queries: { type: 'string' },
      table: { type: 'string', multiple: true },
      input: { type: 'string' },
      'infer-types': { type: 'boolean' },
      parameters: { type: 'string' },
      'result-format': { type: 'string' },
      limit: { type: 'string' },
      index: { type: 'string', multiple: true },
      'hide-values': { type: 'boolean' },
      'failures-only': { type: 'boolean' },
    },
  });
  if (v.help) {
    console.log(usage);
    return 0;
  }
  const [cmd, suitePath, dataPath] = positionals;
  if (cmd === 'list' && positionals.length === 1) {
    console.log(expectationTypes.join('\n'));
    return 0;
  }
  if (cmd !== 'validate' || positionals.length !== 3) throw new Error(usage);
  if (v.json && v.html) throw new Error('Choose one report format');
  if (v.limit !== undefined && !/^\d+$/.test(v.limit))
    throw new Error('Expected a nonnegative sample size');
  const parameters = parseDataJson(v.parameters ?? '{}');
  if (!parameters || typeof parameters !== 'object' || Array.isArray(parameters))
    throw new Error('Expected a JSON object for --parameters');
  const suite = await readSuite(suitePath);
  const data = await readData(dataPath, {
    format: v.input as InputFormat,
    inferTypes: v['infer-types'],
  });
  const tables: Record<string, typeof data> = Object.create(null);
  for (const spec of v.table ?? []) {
    const split = spec.indexOf('=');
    const key = spec.slice(0, split),
      path = spec.slice(split + 1);
    if (split < 1 || !path || path === '-' || Object.hasOwn(tables, key))
      throw new Error('Use --table NAME=FILE with a distinct name');
    tables[key] = await readData(path, { inferTypes: v['infer-types'] });
  }
  const queryResults = v.queries ? savedResults(await readFile(v.queries, 'utf8')) : undefined;
  const result = validate(data, suite, {
    tables,
    queryResults,
    result_format: {
      result_format: v['result-format'] as Extract<ResultFormat, string>,
      partial_unexpected_count: Number(v.limit ?? 20),
      unexpected_index_column_names: v.index,
      exclude_unexpected_values: v['hide-values'],
    },
    only_return_failures: v['failures-only'],
    parameters,
  });
  console.log(v.json ? toJson(result) : v.html ? renderHtml(result) : renderText(result));
  if (result.results.some((r) => r.exception_info.raised_exception)) return 2;
  return result.success ? 0 : 1;
}
main()
  .then((status) => {
    process.exitCode = status;
  })
  .catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    if (error instanceof Error && 'code' in error && error.code === 'ERR_PARSE_ARGS_UNKNOWN_OPTION') {
      console.error('Run gx-ts --help for usage.');
    }
    process.exitCode = 2;
  });
