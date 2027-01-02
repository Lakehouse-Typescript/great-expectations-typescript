import assert from 'node:assert/strict';
import test from 'node:test';
import { ExpectationSuite, validate, fromColumns } from '../src/index.ts';

const statistics = new ExpectationSuite('readings')
  .add('expect_column_mean_to_be_between', { column: 'x', min_value: -Number.MAX_VALUE })
  .add('expect_column_stdev_to_be_between', { column: 'x', min_value: 0 })
  .add('expect_column_value_z_scores_to_be_less_than', {
    column: 'x',
    double_sided: true,
    threshold: 0.75,
  })
  .add('expect_column_values_to_not_be_outliers', { column: 'x', method: 'std', multiplier: 0.75 });
const inspect = (x: number[]) =>
  validate(fromColumns({ x }), statistics, { result_format: 'COMPLETE' }).results;

test('a representable mean survives an overflowing sum and cancellation', () => {
  const max = Number.MAX_VALUE;
  for (const n of [2, 3, 5, 97]) {
    const [avg, spread] = inspect(Array(n).fill(max));
    assert.equal(avg.result.observed_value, max);
    assert.equal(spread.result.observed_value, 0);
  }
  const s = new ExpectationSuite('sum').add('expect_column_sum_to_be_between', {
    column: 'x',
    min_value: 3,
    max_value: 3,
  });
  assert.ok(validate(fromColumns({ x: [max, max, 3, -max, -max] }), s).success);
  assert.throws(
    () => validate(fromColumns({ x: [max, max] }), s, { catch_exceptions: false }),
    /numeric range/,
  );
});

test('sample deviation and row classifications stay stable across powers of two', () => {
  for (const exponent of [-1000, -700, -40, 0, 40, 700, 1000]) {
    const unit = 2 ** exponent;
    const [avg, spread, z, outliers] = inspect([-unit, 0, unit]);
    assert.equal(avg.result.observed_value, 0);
    assert.equal(spread.result.observed_value, unit);
    for (const check of [z, outliers]) assert.deepEqual(check.result.unexpected_index_list, [0, 2]);
  }
});

test('the rounded mean of two adjacent numbers preserves symmetric distances', () => {
  for (const offset of [1e16, -1e16]) {
    const [, spread, z, outliers] = inspect([offset, offset + 2]);
    assert.equal(spread.result.observed_value, Math.SQRT2);
    assert.equal(z.success, true);
    assert.equal(outliers.success, true);
  }
});
test('unrepresentable sample deviation is an execution error but standardized distances stay finite', () => {
  const [, spread, z, outliers] = inspect([-Number.MAX_VALUE, Number.MAX_VALUE]);
  assert.match(spread.exception_info.exception_message!, /deviation exceeds/);
  assert.equal(z.success, true);
  assert.equal(outliers.success, true);
});
test('interpolation preserves constant subnormal measurements and spans opposite extremes', () => {
  const suite = new ExpectationSuite('median')
    .add('expect_column_median_to_be_between', { column: 'x', min_value: 0 })
    .add('expect_column_quantile_values_to_be_between', {
      column: 'x',
      allow_relative_error: 'midpoint',
      quantile_ranges: { quantiles: [0.5], value_ranges: [[0, null]] },
    });
  for (const [x, expected] of [
    [[Number.MIN_VALUE, Number.MIN_VALUE], Number.MIN_VALUE],
    [[-Number.MAX_VALUE, Number.MAX_VALUE], 0],
  ] as const) {
    const [median, quantiles] = validate(fromColumns({ x }), suite).results;
    assert.equal(median.result.observed_value, expected);
    assert.deepEqual(quantiles.result.observed_value, { quantiles: [0.5], values: [expected] });
  }
});

test('KL divergence distinguishes a tiny positive probability from zero', () => {
  for (const weight of [Number.MIN_VALUE, 0]) {
    const suite = new ExpectationSuite('rare').add('expect_column_kl_divergence_to_be_less_than', {
      column: 'x',
      partition_object: { values: ['a', 'b'], weights: [weight, 1] },
      threshold: 745,
    });
    const [outcome] = validate([{ x: 'a' }], suite).results;
    assert.equal(outcome.success, weight > 0);
    assert.equal(outcome.result.observed_value, weight ? -Math.log(weight) : null);
  }
});
