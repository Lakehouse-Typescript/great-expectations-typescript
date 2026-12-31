import test from 'node:test';
import assert from 'node:assert/strict';
import {
  batch,
  fromColumns,
  parseSuite,
  validate,
  runCheckpoint,
  renderHtml,
  renderText,
  ExpectationSuite,
  ConfigurationError,
  toJson,
  type Condition,
} from '../src/index.ts';

const make = () => new ExpectationSuite('orders');
const rows = [
  { id: 'a', x: null },
  { id: 'b', x: 3 },
  { id: 'c', x: 3 },
  { id: 'd', x: 8 },
];
const unique = make().add('expect_column_values_to_be_unique', { column: 'x' });
test('legacy and modern suites, named parameters and metadata round trip', () => {
  const suite = parseSuite({
    expectation_suite_name: 'old',
    evaluation_parameters: { low: 2 },
    meta: { a: [1] },
    expectations: [
      {
        expectation_type: 'expect_column_values_to_be_between',
        kwargs: { column: 'x', min_value: { $PARAMETER: 'low' }, mostly: 1 },
        meta: { tag: 'test' },
      },
    ],
  });
  assert.deepEqual(parseSuite(JSON.parse(toJson(suite))), suite);
  assert.equal(validate(rows, suite).success, true);
  assert.equal(validate(rows, suite, { parameters: { low: 4 } }).success, false);
  assert.equal(validate(rows, suite).success, true);
  assert.throws(
    () => validate(rows, suite, { parameters: { low: false }, catch_exceptions: false }),
    /min_value/,
  );
  assert.deepEqual(JSON.parse(JSON.stringify(unique)), parseSuite(unique));
});

test('filters distinguish adjacent bigint IDs and their text forms in one run', () => {
  const id = 9223372036854775807n;
  const data = [id - 1n, id, String(id), 1].map((id) => ({ id, amount: null }));
  const suite = make();
  for (const parameter of [id, String(id), id - 1n, id]) {
    suite.add('expect_column_values_to_not_be_null', {
      column: 'amount',
      row_condition: { type: 'comparison', column: { name: 'id' }, operator: '==', parameter },
    });
  }
  suite.add('expect_column_values_to_not_be_null', {
    column: 'amount',
    row_condition: {
      type: 'comparison',
      column: { name: 'id' },
      operator: 'IN',
      parameter: [1n, id],
    },
  });
  const run = validate(data, suite, { result_format: 'COMPLETE', catch_exceptions: false });
  assert.deepEqual(
    run.results.map((r) => r.result.unexpected_index_list),
    [[1], [2], [0], [1], [1, 3]],
  );
});

test('bigint sets and mixed numeric bounds compare without rounding', () => {
  const min = -9223372036854775808n;
  const data = [{ id: min }, { id: min + 1n }, { id: 1 }];
  const suite = make()
    .add('expect_column_values_to_be_in_set', { column: 'id', value_set: [min, 1n] })
    .add('expect_column_values_to_be_between', {
      column: 'id',
      min_value: min,
      strict_min: true,
      max_value: 1,
    })
    .add('expect_column_min_to_be_between', { column: 'id', min_value: min, max_value: min });
  const { results } = validate(data, suite, { catch_exceptions: false });
  assert.deepEqual(results[0].result.partial_unexpected_index_list, [1]);
  assert.deepEqual(results[1].result.partial_unexpected_index_list, [0]);
  assert.equal(results[2].result.observed_value, min);
  assert.ok(results[2].success);
  assert.throws(
    () =>
      make().add('expect_column_values_to_be_between', {
        column: 'id',
        min_value: 0,
        max_value: min,
      }),
    ConfigurationError,
  );
});

test('configuration errors identify the expectation and field', () => {
  const bad = (kwargs: unknown) =>
    parseSuite({
      name: 'a',
      expectations: [{ type: 'expect_column_values_to_be_between', kwargs }],
    });
  for (const kwargs of [
    { column: 'x' },
    { column: 'x', min_value: null },
    { column: 'x', min_value: 4, max_value: 2 },
    { column: 'x', min_value: 1, mostly: 1.01 },
    { column: 'x', min_value: 1, ignore: true },
    { min_value: 1 },
    { column: 'x', min_value: 1, max_value: '10' },
  ]) {
    assert.throws(() => bad(kwargs), /expectations\[0\]/);
  }
  for (const type of ['toString', '__proto__', 'expect_external_query']) {
    assert.throws(
      () => parseSuite({ name: 'x', expectations: [{ type, kwargs: {} }] }),
      ConfigurationError,
    );
  }
  assert.throws(
    () => parseSuite({ name: 'a', expectation_suite_name: 'b', expectations: [] }),
    /Conflicting/,
  );
  assert.throws(
    () =>
      make().add('expect_column_quantile_values_to_be_between', {
        column: 'x',
        quantile_ranges: { quantiles: [0.5], value_ranges: [] },
      }),
    /ordered range/,
  );
  assert.throws(
    () => validate(rows, unique, { result_format: { partial_unexpected_count: -1 } }),
    /partial_unexpected_count/,
  );
});
test('mostly uses nonmissing rows, nullity uses all rows and empty domains pass', () => {
  const suite = make()
    .add('expect_column_values_to_be_unique', { column: 'x', mostly: 1 / 3 })
    .add('expect_column_values_to_not_be_null', { column: 'x', mostly: 0.75 })
    .add('expect_column_values_to_be_null', { column: 'x', mostly: 0.3 });
  const result = validate(rows, suite);
  assert.deepEqual(
    result.results.map((r) => r.success),
    [true, true, false],
  );
  assert.equal(result.results[0].result.unexpected_percent_total, 50);
  assert.equal(result.results[1].result.missing_count, undefined);
  const empty = validate(batch([], ['x']), suite);
  assert.equal(empty.success, true);
  assert.equal(empty.results[0].result.unexpected_percent, null);
  assert.equal(
    validate([{ x: null }, { x: undefined }, { x: NaN }, {}], unique).results[0].result
      .missing_count,
    4,
  );
  assert.equal(validate([], make()).statistics.success_percent, null);
});
test('filters compose, preserve positions and validate referenced columns even on empty input', () => {
  const condition: Condition = {
    type: 'and',
    conditions: [
      { type: 'nullity', column: { name: 'x' }, is_null: false },
      {
        type: 'or',
        conditions: [
          { type: 'comparison', column: { name: 'id' }, operator: 'IN', parameter: ['b', 'c'] },
          {
            type: 'column_comparison',
            column: { name: 'x' },
            operator: '<',
            other_column: { name: 'x' },
          },
        ],
      },
    ],
  };
  const suite = make()
    .add('expect_column_values_to_be_unique', { column: 'x', row_condition: condition })
    .add('expect_table_row_count_to_equal', {
      value: 1,
      row_condition: { type: 'comparison', column: { name: 'x' }, operator: '>', parameter: 5 },
    });
  const r = validate(rows, suite, { result_format: 'COMPLETE' });
  assert.deepEqual(r.results[0].result.unexpected_index_list, [1, 2]);
  assert.equal(r.results[0].result.element_count, 2);
  assert.equal(r.results[1].success, true);
  assert.throws(
    () => validate(batch([], ['x']), suite, { catch_exceptions: false }),
    /Missing column/,
  );
});
test('format levels, bounded samples, identifiers, and redacted counts', () => {
  assert.deepEqual(validate(rows, unique, { result_format: 'BOOLEAN_ONLY' }).results[0].result, {});
  const basic = validate(rows, unique, { result_format: 'BASIC' }).results[0].result;
  assert.deepEqual(basic.partial_unexpected_list, [3, 3]);
  assert.equal(basic.partial_unexpected_index_list, undefined);
  const summary = validate(rows, unique, {
    result_format: { partial_unexpected_count: 1, include_unexpected_rows: true },
  }).results[0].result;
  assert.deepEqual(summary.partial_unexpected_counts, [{ value: 3, count: 1 }]);
  assert.deepEqual(summary.unexpected_rows, [rows[1]]);
  assert.equal(summary.unexpected_list, undefined);
  const complete = validate(rows, unique, {
    result_format: {
      result_format: 'COMPLETE',
      exclude_unexpected_values: true,
      unexpected_index_column_names: ['id'],
      partial_unexpected_count: 0,
      return_unexpected_index_query: false,
    },
  }).results[0].result;
  assert.deepEqual(complete.unexpected_index_list, [{ id: 'b' }, { id: 'c' }]);
  for (const k of [
    'unexpected_index_query',
    'partial_unexpected_list',
    'unexpected_list',
    'partial_unexpected_counts',
    'partial_unexpected_index_list',
  ])
    assert.ok(!Object.hasOwn(complete, k));
});
test('execution failures are critical, and filtering leaves statistics intact', () => {
  const suite = make()
    .add('expect_table_row_count_to_equal', { value: 4 })
    .add('expect_column_to_exist', { column: 'missing' }, { severity: 'warning' })
    .add('expect_column_values_to_match_regex', { column: 'x', regex: '[' }, { severity: 'info' })
    .add('expect_table_row_count_to_equal', { value: { $PARAMETER: 'total' } });
  const result = validate(rows, suite, { only_return_failures: true });
  assert.equal(result.results.length, 3);
  assert.equal(result.statistics.success_percent, 25);
  assert.equal(result.meta.maximum_severity_failure, 'critical');
  assert.equal(result.results[0].exception_info.raised_exception, false);
  assert.equal(result.results[1].exception_info.raised_exception, true);
  assert.match(result.results[2].exception_info.exception_message!, /total/);
  assert.throws(() => validate(rows, suite, { catch_exceptions: false }), SyntaxError);
  assert.equal(
    validate(
      rows,
      make().add('expect_column_to_exist', { column: 'missing' }, { severity: 'warning' }),
    ).meta.maximum_severity_failure,
    'warning',
  );
});
test('tuple comparisons use structural equality and configurable null policies', () => {
  const data = [
    { a: 'a,b', b: 'c' },
    { a: 'a', b: 'b,c' },
    { a: null, b: 1 },
    { a: null, b: null },
  ];
  const suite = make()
    .add('expect_compound_columns_to_be_unique', { column_list: ['a', 'b'] })
    .add('expect_column_pair_values_to_be_equal', {
      column_A: 'a',
      column_B: 'b',
      ignore_row_if: 'either_value_is_missing',
    })
    .add('expect_multicolumn_values_to_be_equal', {
      column_list: ['a', 'b'],
      ignore_row_if: 'never',
    })
    .add('expect_multicolumn_sum_to_equal', { column_list: ['a', 'b'], sum_total: 1 });
  const r = validate(data, suite);
  assert.equal(r.results[0].success, true);
  assert.equal(r.results[1].result.missing_count, 2);
  assert.equal(r.results[2].result.unexpected_count, 3);
  assert.equal(r.results[3].exception_info.raised_exception, true);
  const objects = [{ x: { a: 1, b: 2 } }, { x: { b: 2, a: 1 } }, { x: '1' }, { x: 1 }];
  assert.equal(validate(objects, unique).results[0].result.unexpected_count, 2);
});
test('numeric boundaries, cancellation, constants and exact integer comparisons', () => {
  const r = validate(
    fromColumns({ x: [1e16, 1, -1e16], y: [4, 4, 4] }),
    make()
      .add('expect_column_sum_to_be_between', { column: 'x', min_value: 1, max_value: 1 })
      .add('expect_column_values_to_not_be_outliers', { column: 'y', method: 'std' })
      .add('expect_column_value_z_scores_to_be_less_than', {
        column: 'y',
        double_sided: true,
        threshold: 0,
      })
      .add('expect_column_quantile_values_to_be_between', {
        column: 'x',
        allow_relative_error: 'linear',
        quantile_ranges: { quantiles: [0.5], value_ranges: [[1, 1]] },
      }),
  );
  assert.equal(r.success, true);
  const big = fromColumns({ x: [9007199254740992n, 9007199254740993n] });
  assert.equal(
    validate(
      big,
      make().add('expect_column_values_to_be_increasing', { column: 'x', strictly: true }),
    ).success,
    true,
  );
  assert.equal(
    validate(big, make().add('expect_column_sum_to_be_between', { column: 'x', min_value: 0 }))
      .results[0].exception_info.raised_exception,
    true,
  );
  assert.equal(toJson(9007199254740993n), '"9007199254740993"');
});
test('strings use Unicode code points, exact dates and JSON Schema formats', () => {
  const suite = make()
    .add('expect_column_value_lengths_to_equal', { column: 'char', value: 1 })
    .add('expect_column_values_to_match_strftime_format', {
      column: 'day',
      strftime_format: '%Y.%m.%d',
    })
    .add('expect_column_values_to_match_json_schema', {
      column: 'json',
      json_schema: { type: 'string', format: 'email' },
    })
    .add('expect_column_values_to_be_in_type_list', { column: 'char', type_list: ['str', 'int'] });
  const r = validate(
    fromColumns({
      char: ['👏', 'a', 'b'],
      day: ['2000.02.29', '1900.02.29', '2020x02x29'],
      json: ['"a@b.org"', '"wrong"', '{'],
    }),
    suite,
    { catch_exceptions: false },
  );
  assert.deepEqual(
    r.results.map((x) => x.result.unexpected_count),
    [0, 2, 2, 0],
  );
});
test('arbitrary column names use own fields and the report escapes data', () => {
  const data = fromColumns({ constructor: ['<script>', '<script>'], ['__proto__']: [1, 2] });
  const summary = validate(
    data,
    new ExpectationSuite('</title>')
      .add('expect_column_values_to_be_unique', { column: 'constructor' })
      .add('expect_column_to_exist', { column: '__proto__' }),
  );
  assert.equal(summary.statistics.successful_expectations, 1);
  assert.doesNotMatch(renderHtml(summary), /<script>|<title><\/title>/);
  assert.match(renderHtml(summary), /&lt;script&gt;/);
  assert.match(renderText(summary), /2 unexpected/);
  assert.throws(() => fromColumns({ x: [1], y: [] }), /length/);
  assert.throws(() => batch([{ x: 1 }], ['y']), /Undeclared/);
});
test('checkpoints reload data, route actions once and propagate action errors', async () => {
  const calls: string[] = [];
  const validations = [
    { name: 'one', data: async () => rows, suite: unique },
    { name: '__proto__', data: [{ x: 1 }], suite: unique },
  ];
  const r = await runCheckpoint({
    name: 'nightly',
    validations,
    actions: [
      {
        on: 'success',
        run: () => {
          calls.push('pass');
        },
      },
      {
        on: 'failure',
        run: () => {
          calls.push('fail');
        },
      },
      {
        run: async () => {
          calls.push('all');
        },
      },
    ],
  });
  assert.equal(r.run_results.__proto__.success, true);
  assert.deepEqual(calls, ['fail', 'all']);
  await assert.rejects(
    runCheckpoint({ name: 'x', validations: [...validations, ...validations] }),
    /unique/,
  );
  await assert.rejects(
    runCheckpoint({
      name: 'x',
      validations,
      actions: [
        {
          run: () => {
            throw new Error('write failed');
          },
        },
      ],
    }),
    /write failed/,
  );
});
test('distribution checks align categories, reserve new mass and handle infinite drift', () => {
  const data = fromColumns({ x: ['start', 'end', 'start', 'other', null] });
  const suite = make()
    .add('expect_column_kl_divergence_to_be_less_than', {
      column: 'x',
      partition_object: { values: ['end', 'start'], weights: [0.5, 0.5] },
      threshold: 1,
    })
    .add('expect_column_kl_divergence_to_be_less_than', {
      column: 'x',
      partition_object: { values: ['end', 'start'], weights: [1 / 3, 2 / 3] },
      tail_weight_holdout: 0.25,
      threshold: 0.001,
    })
    .add('expect_column_kl_divergence_to_be_less_than', {
      column: 'x',
      partition_object: null,
      bucketize_data: false,
      threshold: 0,
    });
  const r = validate(data, suite, { catch_exceptions: false });
  assert.deepEqual(
    r.results.map((r) => r.success),
    [false, true, true],
  );
  assert.equal(r.results[0].result.observed_value, null);
  assert.deepEqual(r.results[1].result.details?.expected_partition, {
    values: ['end', 'start', 'other'],
    weights: [0.25, 0.5, 0.25],
  });
  assert.throws(
    () =>
      make().add('expect_column_kl_divergence_to_be_less_than', {
        column: 'x',
        partition_object: { values: ['a'], weights: [0.4] },
        threshold: 0,
      }),
    /sum to one/,
  );
  assert.throws(
    () =>
      make().add('expect_column_kl_divergence_to_be_less_than', {
        column: 'x',
        partition_object: { values: [1, 1n], weights: [0.5, 0.5] },
        threshold: 0,
      }),
    /distinct value/,
  );
});
test('histograms include the final edge, use both tails and apply internal holdout', () => {
  const suite = make()
    .add('expect_column_kl_divergence_to_be_less_than', {
      column: 'x',
      partition_object: { bins: [0, 1, 2], weights: [0.2, 0.4], tail_weights: [0.2, 0.2] },
      threshold: 0,
    })
    .add('expect_column_kl_divergence_to_be_less_than', {
      column: 'x',
      partition_object: { bins: [-1, 0, 1, 3], weights: [0.25, 0, 0.75] },
      internal_weight_holdout: 0.2,
      threshold: 0,
    })
    .add('expect_column_kl_divergence_to_be_less_than', {
      column: 'x',
      partition_object: null,
      threshold: 0,
    });
  const r = validate(fromColumns({ x: [-1, 0, 1, 2, 3] }), suite, { catch_exceptions: false });
  assert.ok(r.success);
  assert.deepEqual(r.results[0].result.details?.observed_partition, {
    bins: [0, 1, 2],
    weights: [0.2, 0.4],
    tail_weights: [0.2, 0.2],
  });
  assert.throws(
    () =>
      make().add('expect_column_kl_divergence_to_be_less_than', {
        column: 'x',
        partition_object: { bins: [1, 0], weights: [1] },
        threshold: 0,
      }),
    ConfigurationError,
  );
});
test('flexible dates check the calendar independently of the local timezone', () => {
  const data = fromColumns({
    date: [
      '2024-02-29T18:40:01+01:00',
      '18 April 2024',
      'Jan 3rd, 2026',
      '12/31/2023',
      '20260101',
      '2023-02-29',
      'March 33, 2023',
      'abc',
      '2025-01-01T24:00Z',
    ],
  });
  const r = validate(
    data,
    make().add('expect_column_values_to_be_dateutil_parseable', { column: 'date' }),
    { result_format: 'COMPLETE' },
  );
  assert.deepEqual(r.results[0].result.unexpected_index_list, [5, 6, 7, 8]);
});
test('identifier samples include tested columns unless values are hidden', () => {
  const suite = make().add('expect_column_values_to_be_unique', { column: 'x' });
  const r = validate(rows, suite, {
    result_format: {
      result_format: 'COMPLETE',
      unexpected_index_column_names: ['id'],
      partial_unexpected_count: 1,
    },
  });
  assert.deepEqual(r.results[0].result.partial_unexpected_index_list, [{ x: 3, id: 'b' }]);
  assert.deepEqual(r.results[0].result.partial_unexpected_counts, [{ value: 3, count: 2 }]);
  const redacted = validate(rows, suite, {
    result_format: {
      exclude_unexpected_values: true,
      include_unexpected_rows: true,
      unexpected_index_column_names: ['id'],
    },
  });
  assert.equal(redacted.results[0].result.unexpected_rows, undefined);
  assert.deepEqual(redacted.results[0].result.partial_unexpected_index_list, [
    { id: 'b' },
    { id: 'c' },
  ]);
});
test('LIKE escapes and safe integer membership work on file-oriented types', () => {
  const suite = make()
    .add('expect_column_values_to_match_like_pattern', {
      column: 'code',
      like_pattern: 'A!_%',
      escape: '!',
    })
    .add('expect_column_values_to_be_in_set', { column: 'id', value_set: [1, 2] });
  const r = validate(
    [
      { code: 'A_x', id: 1n },
      { code: 'Ab', id: 2n },
    ],
    suite,
  );
  assert.deepEqual(
    r.results.map((x) => x.result.unexpected_count),
    [1, 0],
  );
});

test('quantile interpolation and open-ended bounds', () => {
  const xs = fromColumns({ x: [10, 20, 30, 40] });
  for (const [method, expected] of [
    ['nearest', 30],
    ['lower', 20],
    ['higher', 30],
    ['midpoint', 25],
    ['linear', 25],
  ] as const) {
    const s = make().add('expect_column_quantile_values_to_be_between', {
      column: 'x',
      allow_relative_error: method,
      quantile_ranges: {
        quantiles: [0, 0.5, 1],
        value_ranges: [
          [null, 10],
          [expected, expected],
          [40, null],
        ],
      },
    });
    assert.equal(validate(xs, s).success, true, method);
    assert.equal(validate(batch([], ['x']), s).success, false);
  }
});
test('type checks distinguish mixed values and dates, and accept common aliases', () => {
  const row = { d: new Date(), a: [1], obj: { x: true }, b: true, n: 1.25, i: 1, big: 2n };
  for (const [column, type_] of Object.entries({
    d: 'datetime',
    a: 'array',
    obj: 'dict',
    b: 'bool',
    n: 'double',
    i: 'integer',
    big: 'bigint',
  })) {
    const run = validate(
      [row],
      make()
        .add('expect_column_type_to_be', { column, type_ })
        .add('expect_column_values_to_be_of_type', { column, type_ }),
      { catch_exceptions: false },
    );
    assert.equal(run.success, true, column);
  }
  const bad = validate(
    [{ x: 1 }, { x: '2' }],
    make()
      .add('expect_column_type_to_be', { column: 'x', type_: 'int' })
      .add('expect_column_values_to_be_of_type', { column: 'x', type_: 'typo' }),
  );
  assert.equal(bad.results[0].result.observed_value, 'mixed');
  assert.equal(bad.results[1].exception_info.raised_exception, true);
});
test('condition operators select exactly the intended rows', () => {
  const suite = make();
  for (const [operator, value] of [
    ['==', 2],
    ['!=', 2],
    ['<', 0],
    ['<=', 2],
    ['>', 1],
    ['>=', 3],
  ] as const) {
    suite.add('expect_table_row_count_to_equal', {
      row_condition: { type: 'comparison', operator, column: { name: 'x' }, parameter: 3 },
      value,
    });
  }
  assert.ok(validate(rows, suite).success);
});
test('calendar directives support literal percents and precise offsets', () => {
  const suite = make().add('expect_column_values_to_match_strftime_format', {
    column: 'x',
    strftime_format: '%y-%m-%d %I:%M:%S.%f %p %z %%',
  });
  const r = validate(
    [{ x: '24-02-29 11:00:01.3 AM +01:00 %' }, { x: '24-02-29 11:00:01.3 AM +24:00 %' }],
    suite,
  );
  assert.equal(r.results[0].result.unexpected_count, 1);
  assert.throws(
    () =>
      validate(
        rows,
        make().add('expect_column_values_to_match_json_schema', {
          column: 'x',
          json_schema: { $async: true },
        }),
        { catch_exceptions: false },
      ),
    /synchronous/,
  );
});
