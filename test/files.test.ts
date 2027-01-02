import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { field, schema, tableFromArrays, tableToIPC, tableFromIPC } from 'arrow-typescript';
import { writeParquet } from 'parquet-typescript';
import { validate, fromArrow, ExpectationSuite } from '../src/index.ts';
import { readData, readSuite, parseCsv, parseDataJson, parseJsonLines } from '../src/node.ts';

const suite = new ExpectationSuite('sales').add('expect_column_values_to_be_unique', {
  column: 'id',
});
test('CSV handles quotes, newlines, identifiers, BOMs and empty tables', () => {
  const csv = '\uFEFFid,n,ok,note\r\n001,3.5,true,"hello,\r\n""there"""\r\n002,,false,ok';
  assert.deepEqual(parseCsv(csv, { inferTypes: true }).rows, [
    { id: '001', n: 3.5, ok: true, note: 'hello,\r\n"there"' },
    { id: '002', n: null, ok: false, note: 'ok' },
  ]);
  assert.deepEqual(parseCsv(csv).rows[1], { id: '002', n: null, ok: 'false', note: 'ok' });
  assert.deepEqual(parseCsv('id\n9007199254740993', { inferTypes: true }).rows, [
    { id: '9007199254740993' },
  ]);
  assert.deepEqual(parseCsv('id,x\n'), { rows: [], columns: ['id', 'x'] });
  assert.throws(() => parseCsv('a,a\n1,2'), /distinct/);
  assert.throws(() => parseCsv('a,b\n1'));
  assert.throws(() => parseCsv(''));
});
test('JSON data preserves nested integer values and requires narrowing', () => {
  const value = parseDataJson('{"ids":[9007199254740993,null,1]}');
  // @ts-expect-error Narrow the JSON value before accessing object fields.
  assert.equal(value.ids[0], 9007199254740993n);
  assert.deepEqual(value, { ids: [9007199254740993n, null, 1] });
});
test('JSON Lines retains source line numbers in parse errors', () => {
  assert.deepEqual(parseJsonLines('{"a":1}\r\n\n{"b":2}\n').columns, ['a', 'b']);
  assert.throws(() => parseJsonLines('{}\n\n{'), /line 3/);
  assert.throws(() => parseJsonLines('1'), /row 0/);
});
test('Arrow IPC table and record batch preserve nulls and 64-bit IDs', () => {
  const t = tableFromArrays(
    { id: [1n, 2n, 1n], value: ['tea', null, 'coffee'] },
    schema([field('id', 'uint64'), field('value', 'utf8')]),
  );
  const restored = tableFromIPC(tableToIPC(t, 'file'));
  const b = fromArrow(restored);
  assert.deepEqual(b.rows[1], { id: 2n, value: null });
  assert.deepEqual(fromArrow(restored.batches[0]), b);
  assert.equal(validate(b, suite).results[0].result.unexpected_count, 2);
});
test('Parquet and empty file schemas, JSON, CSV and suites', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'gx-files-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const parquet = join(dir, 'data.parquet');
  const fields = [{ name: 'id', type: 'long' as const }];
  for (const rows of [[{ id: 1n }, { id: 2n }], []]) {
    await writeFile(parquet, writeParquet(fields, rows));
    const data = await readData(parquet);
    assert.deepEqual(data, { rows, columns: ['id'] });
    assert.equal(validate(data, suite).success, true);
  }
  for (const [file, input] of [
    ['data.csv', 'id\n1'],
    ['data.json', '[{"id":1}]'],
    ['data.ndjson', '{"id":1}'],
  ]) {
    await writeFile(join(dir, file), input);
    assert.deepEqual((await readData(join(dir, file), { inferTypes: true })).rows, [{ id: 1 }]);
  }
  await writeFile(join(dir, 'suite.json'), JSON.stringify(suite));
  assert.equal((await readSuite(join(dir, 'suite.json'))).name, 'sales');
  await assert.rejects(readData('data.unknown'), /Choose/);
});
test('CLI reports validation outcomes and usage failures separately', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'gx-cli-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'suite.json');
  await writeFile(path, JSON.stringify(suite));
  const command = (args: string[], input: string) =>
    spawnSync(
      process.execPath,
      [
        '--experimental-strip-types',
        '--no-warnings',
        fileURLToPath(new URL('../src/cli.ts', import.meta.url)),
        'validate',
        path,
        '-',
        ...args,
      ],
      { encoding: 'utf8', input },
    );
  const pass = command(['--html'], '[{"id":1}]');
  assert.equal(pass.status, 0, pass.stderr);
  assert.match(pass.stdout, /<!doctype html>/);
  const fail = command(['--json', '--input', 'csv', '--limit', '1'], 'id\na\na');
  assert.equal(fail.status, 1, fail.stderr);
  assert.deepEqual(JSON.parse(fail.stdout).results[0].result.partial_unexpected_list, ['a']);
  assert.equal(command([], '[{}]').status, 2);
  assert.equal(command(['--bad'], '[]').status, 2);
  assert.equal(command([], '{').status, 2);
});

test('64-bit JSON integers retain distinct identities in files and lines', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'gx-ids-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'large.json');
  const records = ['{"id":9007199254740992}', '{"id":9007199254740993}'];
  await writeFile(path, '[' + records.join(',') + ']');
  const data = await readData(path);
  assert.deepEqual(data, parseJsonLines(records.join('\n')));
  assert.deepEqual(data.rows, [{ id: 9007199254740992n }, { id: 9007199254740993n }]);
  assert.ok(validate(data, suite).success);
});

test('suite files and CLI parameters keep the same exact IDs as JSON data', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'gx-id-suite-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'suite.json');
  await writeFile(
    path,
    `\uFEFF{
    "name": "orders",
    "suite_parameters": { "floor": 9007199254740992 },
    "expectations": [
      { "type": "expect_column_values_to_not_be_null", "kwargs": {
        "column": "amount", "row_condition": {
          "type": "comparison", "column": { "name": "id" },
          "operator": "==", "parameter": 9007199254740993
        }
      }},
      { "type": "expect_column_values_to_be_between", "kwargs": {
        "column": "id", "min_value": { "$PARAMETER": "floor" }
      }}
    ]
  }`,
  );
  const input = '{"id":9007199254740992,"amount":42}\n{"id":9007199254740993,"amount":null}';
  const config = await readSuite(path);
  assert.equal(config.suite_parameters?.floor, 9007199254740992n);
  const run = validate(parseJsonLines(input), config, { catch_exceptions: false });
  assert.equal(run.results[0].result.element_count, 1);
  assert.deepEqual(run.results[0].result.partial_unexpected_index_list, [1]);
  assert.ok(run.results[1].success);

  const cli = spawnSync(
    process.execPath,
    [
      '--experimental-strip-types',
      fileURLToPath(new URL('../src/cli.ts', import.meta.url)),
      'validate',
      path,
      '-',
      '--input',
      'jsonl',
      '--json',
      '--parameters',
      '{"floor":9007199254740993}',
    ],
    { input, encoding: 'utf8' },
  );
  assert.equal(cli.status, 1, cli.stderr);
  const { results } = JSON.parse(cli.stdout);
  assert.deepEqual(results[0].result.partial_unexpected_index_list, [1]);
  assert.deepEqual(results[1].result.partial_unexpected_index_list, [0]);
  assert.deepEqual(results[1].result.partial_unexpected_list, ['9007199254740992']);
});

test('CLI compares named tables and saved results, and validates option combinations', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'gx-options-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const run = (...args: string[]) =>
    spawnSync(
      process.execPath,
      [
        '--experimental-strip-types',
        '--no-warnings',
        fileURLToPath(new URL('../src/cli.ts', import.meta.url)),
        ...args,
      ],
      { cwd: dir, encoding: 'utf8' },
    );
  assert.match(run('--help').stdout, /--parameters/);
  assert.ok(run('list').stdout.includes('expect_table_row_count_to_equal'));
  const suite = new ExpectationSuite('report')
    .add('expect_table_row_count_to_equal_other_table', { other_table_name: 'archive' })
    .add('expect_query_results_to_match_comparison', {
      base_query: 'a',
      comparison_query: 'b',
      comparison_data_source_name: 'saved',
    })
    .add('expect_table_row_count_to_equal', { value: { $PARAMETER: 'size' } });
  await writeFile(join(dir, 'suite.json'), JSON.stringify(suite));
  await writeFile(join(dir, 'data.json'), '[{"id":1}]');
  await writeFile(
    join(dir, 'saved.json'),
    JSON.stringify({ base: { a: [{ id: 1 }] }, comparisons: { saved: { b: [{ a: 1 }] } } }),
  );
  const args = [
    'validate',
    'suite.json',
    'data.json',
    '--queries',
    'saved.json',
    '--table',
    'archive=data.json',
    '--parameters',
    '{"size":1}',
  ];
  const ok = run(...args);
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /3\/3 passed/);
  await writeFile(join(dir, 'saved.json'), JSON.stringify({
    base: { a: { rows: [{ id: 1 }], columns: ['id'] } },
    comparisons: { saved: { b: [{ a: 1 }] } },
  }));
  assert.equal(run(...args).status, 0);
  await writeFile(join(dir, 'invalid.json'), '{"base":{"a":[1]},"comparisons":{}}');
  const malformed = run(...args.map((arg) => arg === 'saved.json' ? 'invalid.json' : arg));
  assert.equal(malformed.status, 2);
  assert.match(malformed.stderr, /record at row 0/);
  for (const flags of [
    ['--table', 'dup'],
    ['--json', '--html'],
    ['--limit', '-2'],
    ['--table', 'archive=data.json'],
  ])
    assert.equal(run(...args, ...flags).status, 2);
});

test('Arrow validates schema and row totals before publishing a materialized batch', () => {
  const fields = ['__proto__', 'name', 'constructor'].map((name) => ({ name }));
  const columns = [42n, '\uFEFFloaded', null].map((value) => ({ length: 1, get: () => value }));
  const input = { schema: { fields }, numRows: 1, columns };
  const table = { schema: input.schema, batches: [input, input], numRows: 2 };
  const { rows } = fromArrow(table);
  assert.equal(rows.length, 2);
  assert.notEqual(rows[0], rows[1]);
  assert.equal(Object.getPrototypeOf(rows[0]), Object.prototype);
  assert.deepEqual(Object.entries(rows[0]), [
    ['__proto__', 42n],
    ['name', '\uFEFFloaded'],
    ['constructor', null],
  ]);
  assert.throws(() => fromArrow({ ...table, numRows: 3 }), /row count/);
  assert.throws(() => fromArrow({ ...input, numRows: 0 }), /Inconsistent Arrow batch/);
  const duplicates = { fields: [fields[0], fields[0]] };
  assert.throws(() => fromArrow({ schema: duplicates, batches: [] }), /distinct/);
});
