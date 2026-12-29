import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseSuite, validate, expectationTypes, ExpectationSuite } from '../src/index.ts';

const reference = JSON.parse(readFileSync(new URL('./reference.json', import.meta.url), 'utf8'));
const suite = parseSuite(reference.suite);
const result = validate(reference.rows, suite, {
  result_format: 'COMPLETE',
  catch_exceptions: false,
});
for (const { success, expectation_config, result: metrics } of result.results) {
  test('Python GX 1.25.0 · ' + expectation_config.type, () => {
    assert.deepEqual({ success, result: metrics }, reference.results[expectation_config.type]);
  });
}
const extras = new ExpectationSuite('Other local checks')
  .add('expect_column_values_to_match_like_pattern', { column: 'x', like_pattern: 'a_%' })
  .add('expect_column_values_to_not_match_like_pattern', {
    column: 'x',
    like_pattern: 'a\\_%',
    escape: '\\',
  })
  .add('expect_column_values_to_match_like_pattern_list', {
    column: 'x',
    like_pattern_list: ['a%', '%b'],
    match_on: 'all',
  })
  .add('expect_column_values_to_not_match_like_pattern_list', {
    column: 'x',
    like_pattern_list: ['%b', '%c'],
  })
  .add('expect_multicolumn_values_to_be_unique', { column_list: ['x', 'y'] });
test('LIKE patterns, escaping, list modes and composite duplicates', () => {
  const rows = ['a_b', 'abc', 'd', 'abc', 'a🍒'].map((x) => ({ x, y: 1 }));
  const r = validate(rows, extras, { result_format: 'COMPLETE', catch_exceptions: false });
  assert.deepEqual(
    r.results.map((x) => x.result.unexpected_index_list),
    [[2], [0], [1, 2, 3, 4], [0, 1, 3], [1, 3]],
  );
});
const comparison = new ExpectationSuite('reconciliation').add(
  'expect_table_row_count_to_equal_other_table',
  {
    other_table_name: 'ledger',
    row_condition: { type: 'nullity', column: { name: 'x' }, is_null: false },
  },
);
test('comparison tables apply row filters only to the primary batch', () => {
  const rows = [{ x: 1 }, { x: null }];
  const r = validate(rows, comparison, { tables: { ledger: [{ id: 1 }] } });
  assert.ok(r.success);
  assert.deepEqual(r.results[0].result.observed_value, { self: 1, other: 1 });
  assert.throws(
    () => validate(rows, comparison, { catch_exceptions: false }),
    /Missing comparison table/,
  );
});
const queries = new ExpectationSuite('queries').add('expect_query_results_to_match_comparison', {
  base_query: 'select a',
  comparison_data_source_name: 'archive',
  comparison_query: 'select b',
  mostly: 0.5,
});
test('query matches count duplicate occurrences, respect column order and sort nulls first', () => {
  const base = { 'select a': [{ a: 2 }, { a: 2 }, { a: 3 }, { a: null }] };
  const comparisons = { archive: { 'select b': [{ b: 2 }, { b: 3 }, { b: 4 }] } };
  const r = validate([], queries, {
    queryResults: { base, comparisons },
    result_format: 'COMPLETE',
  });
  assert.ok(r.success);
  assert.deepEqual(r.results[0].result, {
    unexpected_count: 2,
    unexpected_percent: 50,
    details: { missing_rows: [{ b: 4 }], unexpected_rows: [{ a: null }, { a: 2 }] },
  });
  assert.throws(() => validate([], queries, { catch_exceptions: false }), /base query/);
  assert.throws(
    () =>
      validate([], queries, { queryResults: { base, comparisons: {} }, catch_exceptions: false }),
    /archive/,
  );
});
test('every published expectation has an executable case', () => {
  assert.deepEqual(
    new Set([
      ...Object.keys(reference.results),
      ...[...extras.expectations, ...comparison.expectations, ...queries.expectations].map(
        (e) => e.type,
      ),
    ]),
    new Set(expectationTypes),
  );
});
const sqlite = JSON.parse(readFileSync(new URL('./sql-reference.json', import.meta.url), 'utf8'));
const sqlResult = validate(sqlite.rows, parseSuite(sqlite.suite), {
  ...sqlite.options,
  result_format: 'COMPLETE',
  catch_exceptions: false,
});
for (const check of sqlResult.results) {
  const name = check.expectation_config.type;
  test('Python GX 1.25.0 SQLite · ' + name, () => {
    const metrics = Object.fromEntries(
      Object.entries(check.result).filter(([k]) => !k.includes('index')),
    );
    assert.deepEqual({ success: check.success, result: metrics }, sqlite.results[name]);
  });
}
test('all named GX checks have Python fixtures', () => {
  const covered = new Set([...Object.keys(reference.results), ...Object.keys(sqlite.results)]);
  assert.equal(covered.size, 58);
  assert.deepEqual(
    expectationTypes.filter((type) => !covered.has(type)),
    ['expect_multicolumn_values_to_be_unique'],
  );
});
