import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { ExpectationSuite, validate } from 'great-expectations-typescript';

// Multiple independent thresholds on the same unsorted numeric column.
const rows = Array.from({ length: 250000 }, (_, i) => ({ x: (i * 6827) % 100003 }));
const suite = new ExpectationSuite('sensor readings');
for (const min of [0, 0.1, 0.2]) {
  for (const metric of [
    'mean',
    'median',
    'stdev',
    'unique_value_count',
    'proportion_of_unique_values',
  ]) {
    suite.add('expect_column_' + metric + '_to_be_between', {
      column: 'x',
      min_value: metric === 'unique_value_count' ? Math.floor(min * rows.length) : min,
    });
  }
  suite.add('expect_column_values_to_not_be_outliers', { column: 'x', multiplier: 1.5 + min });
}
const start = performance.now();
const run = validate(rows, suite, { catch_exceptions: false });
const ms = performance.now() - start;
assert.equal(run.statistics.successful_expectations, 18);
assert.equal(run.results[3].result.observed_value, 100003);
for (let i = 6; i < 18; i++) assert.deepEqual(run.results[i].result, run.results[i % 6].result);
console.log(
  `Validated ${rows.length} rows with 18 checks in ${Math.round(ms)} ms. Peak RSS ${Math.round(process.resourceUsage().maxRSS / 1024)} MiB.`,
);
