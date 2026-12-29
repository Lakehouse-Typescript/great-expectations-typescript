import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { ExpectationSuite, validate } from 'great-expectations-typescript';

const count = Number(process.argv[2] ?? 250000);
if (!Number.isSafeInteger(count) || count < 100)
  throw new Error('Choose an integer of at least 100');
const rows = Array.from({ length: count }, (_, i) => ({
  id: i === count - 1 ? 0 : i,
  region: i % 5,
  gross: i % 100,
  net: (i % 100) - (i % 10),
  tax: i % 10,
}));
const suite = new ExpectationSuite('invoice reconciliation')
  .add('expect_table_row_count_to_equal', { value: count })
  .add('expect_column_values_to_be_unique', { column: 'id' })
  .add('expect_column_pair_values_a_to_be_greater_than_b', {
    column_A: 'gross',
    column_B: 'net',
    or_equal: true,
  })
  .add('expect_multicolumn_sum_to_equal', { column_list: ['net', 'tax'], sum_total: 99 })
  .add('expect_column_values_to_be_between', {
    column: 'gross',
    min_value: 100,
    row_condition: { type: 'comparison', column: { name: 'region' }, operator: '==', parameter: 0 },
  });
const start = performance.now();
const { results } = validate(rows, suite, {
  result_format: { partial_unexpected_count: 3 },
  catch_exceptions: false,
});
assert.deepEqual(
  results.map((r) => r.success),
  [true, false, true, false, false],
);
assert.deepEqual(results[1].result.partial_unexpected_index_list, [0, count - 1]);
assert.equal(results[3].result.unexpected_count, count - Math.floor(count / 100));
assert.equal(results[4].result.unexpected_count, Math.ceil(count / 5));
assert.deepEqual(results[4].result.partial_unexpected_index_list, [0, 5, 10]);
console.log(
  `Validated ${count} rows in ${Math.round(performance.now() - start)} ms. Peak RSS ${Math.round(process.resourceUsage().maxRSS / 1024)} MiB.`,
);
