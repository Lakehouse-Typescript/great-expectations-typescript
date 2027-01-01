# Running a validation

[Project overview](../README.md) · [Quick start](../README.md#try-the-example) · [CLI](../README.md#run-a-suite-from-the-terminal)

[Read the data](#read-the-data) · [Match large integer IDs](#match-large-integer-ids) · [Reuse a threshold](#reuse-a-threshold) · [Choose a report](#choose-a-report) · [Compare deliveries](#compare-deliveries) · [Run a checkpoint](#run-a-checkpoint)

## Read the data

The core API accepts arrays of records. It takes column names from the union of own enumerable keys in first-seen order. Use `batch([], ['id', 'total'])` to retain an empty table's schema. An explicit schema also checks for undeclared columns. `fromColumns({ id: [1, 2], total: [29, 15] })` aligns arrays by position.

The Node entry point reads a whole file into memory. Choose a batch that fits in memory alongside the projected columns, indexes and results. Use a single logical batch for global checks such as uniqueness.

```js
import { readData, readSuite } from 'great-expectations-typescript/node';
import { renderText, validate } from 'great-expectations-typescript';

const orders = await readData('examples/orders.json');
const suite = await readSuite('examples/orders.suite.json');
console.log(renderText(validate(orders, suite)));
```

- JSON uses an array of records. JSON Lines uses one object per line. Whole integer tokens outside JavaScript's safe integer range load as `bigint` in data files, suite files and CLI `--parameters`.
- CSV uses the first row for column names, keeps text by default and reads empty cells as null. Set `inferTypes: true` to parse lowercase booleans and numeric values. Identifiers with leading zeroes and large integers stay as text.
- Install `parquet-typescript` alongside the package for Parquet files. Arrow tables and batches from `arrow-typescript` work through `fromArrow`. Both paths preserve the file's column order and native 64-bit integers.
- For standard input, use `gx-ts validate suite.json - --input jsonl`. Other choices are `json`, `csv` and `parquet`.

`fromArrow` checks each batch against the table's column names and declared row count. Pass the complete table to check compound keys across batch boundaries. For example, a suite with `expect_compound_columns_to_be_unique` on `['tenant', 'event_id']` treats the same ID in two tenants as two keys. A repeated key in one tenant reports every matching row in source order.

## Match large integer IDs

For numeric IDs, use an unquoted integer such as `9007199254740993` in a suite file or `--parameters`. Use `9007199254740993n` in TypeScript. Filters, value sets and range bounds keep the exact integer. A quoted ID such as `"9007199254740993"` matches text, so quote IDs on both sides when exchanging files with tools that round large numbers.

Load suite files with `readSuite`. Calling `JSON.parse` first can round the ID before `parseSuite` sees it. The report helper `toJson` emits big integers as strings. To write a suite with numeric IDs in Node.js, use `JSON.stringify(suite, (_, v) => typeof v === 'bigint' ? JSON.rawJSON(String(v)) : v)`.

## Reuse a threshold

A parameter can replace a complete keyword argument. The runtime value takes precedence over the suite's `suite_parameters`. Use a condition object to select rows before evaluation.

```js
import { ExpectationSuite, validate } from 'great-expectations-typescript';

const suite = new ExpectationSuite('paid orders').add(
  'expect_column_values_to_be_between',
  {
    column: 'total',
    min_value: { $PARAMETER: 'floor' },
    mostly: 0.99,
    row_condition: {
      type: 'comparison', column: { name: 'paid' }, operator: '>', parameter: 0,
    },
  },
  { severity: 'warning', meta: { owner: 'finance' } },
);

const result = validate([{ paid: 10, total: 15 }], suite, { parameters: { floor: 1 } });
console.log(result.success); // true
```

Conditions support `comparison` with `==`, `!=`, `<`, `<=`, `>`, `>=`, `IN` and `NOT_IN`. Membership takes an array. Use `column_comparison` with `other_column: { name: 'paid' }` for a second column, or `nullity` with `is_null: true` for missing values. Combine conditions with `{ type: 'and', conditions: [...] }` or `or`.

## Choose a report

| Mode | Row-check output |
| --- | --- |
| `BOOLEAN_ONLY` | Status and execution information with an empty metrics object |
| `BASIC` | Counts, percentages and sample values |
| `SUMMARY` | BASIC plus sample frequencies and positions. This is the default. |
| `COMPLETE` | SUMMARY plus all unexpected values and positions, with frequencies computed over all failures |

```js
const result = validate(orders, suite, {
  result_format: {
    result_format: 'SUMMARY',
    partial_unexpected_count: 5,
    unexpected_index_column_names: ['id'],
    exclude_unexpected_values: true,
  },
  only_return_failures: true,
});
```

Samples default to 20. Identifier columns include the checked values by default. With `exclude_unexpected_values`, map results keep selected identifiers and suppress value samples, full values and row copies. Suite arguments, identifiers, aggregate observations and errors remain visible. Choose identifiers suitable for the report's audience.

Use `include_unexpected_rows` for up to 200 full rows within the sample limit. Set `return_unexpected_index_query: false` to omit the pandas locator string in COMPLETE output. The string describes original positions for a default pandas index.

`renderText`, `renderHtml` and `toJson` return strings. HTML reports are self-contained with expandable details. Big integers become decimal strings in JSON. The CLI writes reports to stdout. Use `--json` or `--html`, plus `--failures-only` to focus on failed checks. Run `gx-ts --help` for all options.

| Exit | Meaning |
| --- | --- |
| 0 | All checks passed |
| 1 | At least one check failed |
| 2 | Usage, input, configuration or execution error |

Suite parsing throws `ConfigurationError` for names outside the supported set, invalid arguments and conflicting bounds. Execution errors become critical failures with an `exception_info` message. Set `catch_exceptions: false` to throw immediately. The suite succeeds when every check passes. Severity is available separately as `meta.maximum_severity_failure`. Filtering results preserves overall statistics.

## Compare deliveries

Pass `{ tables: { ledger: ledgerRows } }` to `validate` for `expect_table_row_count_to_equal_other_table` with `other_table_name: 'ledger'`. The CLI accepts `--table ledger=ledger.json`. A row condition applies to the primary batch.

For `expect_query_results_to_match_comparison`, run both queries through your database client. Supply their outputs by exact query text and comparison source name. For example, a check with `base_query: 'SELECT id FROM orders'`, `comparison_data_source_name: 'archive'` and `comparison_query: 'SELECT order_id FROM sales'` takes these options.

```js
const queryResults = {
  base: { 'SELECT id FROM orders': [{ id: 1 }, { id: 1 }] },
  comparisons: { archive: { 'SELECT order_id FROM sales': [{ order_id: 1 }] } },
};
const result = validate([], suite, { queryResults, result_format: 'COMPLETE' });
```

One of two occurrences matches. The check compares values by column position and counts duplicate rows individually. Matching rows divided by the larger batch size gives the match fraction. Two empty batches match. COMPLETE includes missing and extra rows. Use `--queries saved.json` with the same `queryResults` object as the file contents.

## Run a checkpoint

A checkpoint takes a name and a list of uniquely named validations. Each validation supplies data, a suite and optional overrides. An async data function can load the latest batch at run time. Actions run in order after validation, with `on` set to `success`, `failure` or `always`. Loader and action errors reject the checkpoint promise.

```js
import { writeFile } from 'node:fs/promises';
import { renderHtml, runCheckpoint } from 'great-expectations-typescript';

const run = await runCheckpoint({
  name: 'daily import',
  validations: [{ name: 'orders', suite, data: () => readData('examples/orders.json') }],
  actions: [{
    on: 'always',
    run: ({ run_results }) => writeFile('orders.html', renderHtml(run_results.orders)),
  }],
});
console.log(run.success);
```

See the [complete executable example](../examples/orders.mjs).
