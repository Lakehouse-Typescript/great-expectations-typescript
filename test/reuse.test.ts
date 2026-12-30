import assert from 'node:assert/strict';
import test from 'node:test';
import { ExpectationSuite, validate, fromColumns, type Condition } from '../src/index.ts';
import { key } from '../src/values.ts';

const make = () => new ExpectationSuite('batch');
const distinct = make().add('expect_column_values_to_be_unique', { column: 'id' });
function duplicates(id: unknown[]) {
  return validate(fromColumns({ id }), distinct, {
    catch_exceptions: false,
    result_format: 'COMPLETE',
  }).results[0].result.unexpected_index_list;
}

test('nested keys grow linearly and field order preserves equality', () => {
  function nest(count: number, leaf: unknown) {
    for (let i = 0; i < count; i++) leaf = { x: leaf };
    return leaf;
  }
  const value = nest(100, { x: [1, 2], y: '"\n' });
  const equal = nest(100, { y: '"\n', x: [1, 2] });
  const different = nest(100, { x: [2, 1], y: '"\n' });
  assert.ok(String(key(value)).length < 3000);
  assert.deepEqual(duplicates([value, different, equal]), [0, 2]);
});

test('numeric keys keep safe bigint equality and distinguish strings, tags and binary values', () => {
  const date = new Date('2026-01-01T00:00:00Z');
  const ids = [
    0,
    -0,
    0n,
    '0',
    false,
    null,
    undefined,
    NaN,
    date,
    date.toISOString(),
    ['date', date.toISOString()],
    String(key(date)),
    { x: 9007199254740993n },
    { x: '9007199254740993' },
    { x: ['integer', '9007199254740993'] },
    [Infinity],
    [-Infinity],
    [null],
    ['Infinity'],
    new Uint8Array([1, 2]),
    { '0': 1, '1': 2 },
    new Uint8Array([1, 2]),
    new Uint16Array([513]),
    { id: [1n] },
    { id: [1] },
  ];
  assert.deepEqual(duplicates(ids), [0, 1, 2, 19, 21, 23, 24]);
});
test('shared objects compare structurally and cyclic values give a single captured error', () => {
  const leaf = { code: 1 };
  assert.deepEqual(
    duplicates([
      new Uint8Array([1]).buffer,
      new Uint8Array([2]).buffer,
      new Uint8Array([1]).buffer,
    ]),
    [0, 2],
  );
  assert.deepEqual(
    duplicates([
      { a: leaf, b: leaf },
      { a: { code: 1 }, b: { code: 1 } },
    ]),
    [0, 1],
  );
  const circle: Record<string, unknown> = {};
  circle.self = circle;
  const suite = make()
    .add('expect_column_values_to_be_unique', { column: 'id' })
    .add('expect_table_row_count_to_equal', { value: 1 });
  const run = validate([{ id: circle }], suite);
  assert.match(run.results[0].exception_info.exception_message!, /Circular/);
  assert.ok(run.results[1].success);
  assert.throws(() => duplicates([new Map()]), /record/);
});

test('reuse is isolated by filter, parameter binding, input mutation and validation run', () => {
  const rows = [
    { region: 'DE', x: 3 },
    { region: 'US', x: 7 },
    { region: 'DE', x: 1 },
    { region: 'US', x: 7 },
    { region: 'DE', x: null },
  ];
  const filter: Condition = {
    type: 'comparison',
    column: { name: 'region' },
    operator: '==',
    parameter: 'DE',
  };
  const col = { column: { $PARAMETER: 'field' }, row_condition: filter };
  const suite = make()
    .add('expect_column_values_to_be_unique', col)
    .add('expect_column_values_to_be_unique', { column: 'x' })
    .add('expect_column_median_to_be_between', { ...col, min_value: 0 })
    .add('expect_column_quantile_values_to_be_between', {
      column: 'x',
      quantile_ranges: { quantiles: [0.5], value_ranges: [[0, 9]] },
    })
    .add('expect_column_mean_to_be_between', { ...col, min_value: 0 })
    .add('expect_column_values_to_be_increasing', col)
    .add('expect_column_unique_value_count_to_be_between', { ...col, min_value: 2 })
    .add('expect_column_stdev_to_be_between', { ...col, min_value: 1 })
    .add('expect_column_values_to_not_be_outliers', { column: 'x' })
    .add('expect_column_value_z_scores_to_be_less_than', {
      ...col,
      threshold: 1,
      double_sided: true,
    });
  for (const format of ['BOOLEAN_ONLY', 'BASIC', 'SUMMARY', 'COMPLETE'] as const) {
    const options = { parameters: { field: 'x' }, result_format: format, catch_exceptions: false };
    const run = validate(rows, suite, options);
    const independent = suite.expectations.map(
      (e) => validate(rows, { name: 'independent', expectations: [e] }, options).results[0],
    );
    assert.deepEqual(run.results, independent);
    assert.deepEqual(
      run.results.map((r) => r.success),
      [true, false, true, true, true, false, true, true, true, true],
    );
    if (format === 'COMPLETE') assert.deepEqual(run.results[5].result.unexpected_index_list, [2]);
  }
  rows[0].x = 1;
  const after = validate(rows, suite, { parameters: { field: 'x' } });
  assert.equal(after.results[0].result.unexpected_count, 2);
  assert.equal(after.results[4].result.observed_value, 1);
  assert.equal(after.results[7].result.observed_value, 0);
  assert.equal(
    validate(rows, suite, { parameters: { field: 'region' } }).results[0].result.unexpected_count,
    3,
  );
});
test('a failed numeric projection leaves a valid column available to later checks', () => {
  const suite = make()
    .add('expect_column_mean_to_be_between', { column: 'x', min_value: 0 })
    .add('expect_column_values_to_be_unique', { column: 'x' })
    .add('expect_table_row_count_to_equal', { value: { $PARAMETER: 'missing' } });
  const rows = [{ x: 'a' }, { x: 'b' }];
  assert.throws(() => validate(rows, suite, { catch_exceptions: false }), /finite numbers/);
  const run = validate(rows, suite);
  assert.ok(run.results[1].success);
  assert.match(run.results[2].exception_info.exception_message!, /missing parameter/);
});
test('duplicate compound IDs use identical structural keys across nested records and query results', () => {
  const input = [
    { a: { b: 2, a: 1 }, d: [1n] },
    { a: { a: 1, b: 2 }, d: [1] },
    { a: { a: 1, b: 2 }, d: ['1'] },
  ];
  const suite = make()
    .add('expect_compound_columns_to_be_unique', { column_list: ['a', 'd'] })
    .add('expect_query_results_to_match_comparison', {
      base_query: 'base',
      comparison_query: 'other',
      comparison_data_source_name: 'archive',
    });
  const run = validate(input, suite, {
    queryResults: {
      base: { base: input },
      comparisons: { archive: { other: [input[0], input[0], input[2]] } },
    },
    result_format: 'COMPLETE',
    catch_exceptions: false,
  });
  assert.deepEqual(run.results[0].result.unexpected_index_list, [0, 1]);
  assert.ok(run.results[1].success);
});

test('compound duplicate reporting retains source order, filters, null policy and exact IDs', () => {
  const ids = [
    ['a', 9007199254740993n],
    ['a', 9007199254740992n],
    ['a', 4],
    ['b', 9007199254740993n],
    ['a', 4n],
    ['a', null],
    ['a', 9007199254740993n],
    ['a', undefined],
    ['a', '4'],
    ['a', 4n],
  ];
  const rows = ids.map(([tenant, id], i) => ({ tenant, id, visible: i !== 9 }));
  for (const ignore_row_if of [
    'any_value_is_missing',
    'all_values_are_missing',
    'never',
  ] as const) {
    const suite = make().add('expect_compound_columns_to_be_unique', {
      column_list: ['tenant', 'id'],
      ignore_row_if,
      row_condition: {
        type: 'comparison',
        column: { name: 'visible' },
        operator: '==',
        parameter: true,
      },
    });
    const result = validate(rows, suite, {
      catch_exceptions: false,
      result_format: { result_format: 'COMPLETE', partial_unexpected_count: 2 },
    }).results[0].result;
    const indexes = ignore_row_if === 'any_value_is_missing' ? [0, 2, 4, 6] : [0, 2, 4, 5, 6, 7];
    assert.deepEqual(result.unexpected_index_list, indexes);
    assert.deepEqual(result.partial_unexpected_index_list, [0, 2]);
    assert.equal(result.unexpected_count, indexes.length);
  }
});

test('single and three-part compound identities retain the first and all subsequent copies', () => {
  const rows = [1, 2, 1n, '1', 1].map((id, i) => ({ id, k: i < 4 ? 2n : 3n, x: [1, 'A'] }));
  const suite = make()
    .add('expect_compound_columns_to_be_unique', { column_list: ['id'] })
    .add('expect_multicolumn_values_to_be_unique', { column_list: ['x', 'id', 'k'] });
  const { results } = validate(rows, suite, { catch_exceptions: false, result_format: 'COMPLETE' });
  assert.deepEqual(results[0].result.unexpected_index_list, [0, 2, 4]);
  assert.deepEqual(results[1].result.unexpected_index_list, [0, 2]);
});
