import { distribution } from './distribution.ts';
import { compareQueries } from './comparison.ts';
import type { ValidationOptions } from './validate.ts';
import { batch, type Domain } from './data.ts';
import { key, compare, order } from './values.ts';
import type { Rule } from './suite.ts';
import { kind, typeTest } from './patterns.ts';
import { between, interpolate, quantile } from './numbers.ts';
import { frequencies, type Format, type Metrics, type Outcome } from './results.ts';

function observed(
  success: boolean,
  observed_value: unknown,
  details?: Record<string, unknown>,
): Outcome {
  return { success, result: { observed_value, ...(details && { details }) } };
}
function measure(value: number | string | bigint | null, bounds: Parameters<typeof between>[1]) {
  return observed(between(value, bounds), value);
}
function extreme(values: readonly unknown[], direction: number) {
  let best: unknown = null;
  for (const v of values) {
    if (typeof v !== 'number' && typeof v !== 'string' && typeof v !== 'bigint')
      throw new Error('Expected numbers or strings');
    if (best !== null && Number.isNaN(compare(v, best))) throw new Error('Incomparable values');
    if (best === null || direction * compare(v, best) > 0) best = v;
  }
  return best as number | string | bigint | null;
}
export function aggregate(
  domain: Domain,
  rule: Rule,
  format: Format,
  { tables, queryResults }: ValidationOptions,
): Outcome | undefined {
  const { type, kwargs: k } = rule;
  const { columns, size } = domain;
  const column = () => {
    if (!('column' in k)) throw new Error('Expected a column expectation');
    return domain.column(k.column);
  };
  switch (type) {
    case 'expect_query_results_to_match_comparison':
      return compareQueries(k, format, queryResults);
    case 'expect_column_kl_divergence_to_be_less_than':
      return distribution(column().present, k);
    case 'expect_column_to_exist':
      return {
        success:
          k.column_index == null
            ? columns.includes(k.column)
            : columns[k.column_index] === k.column,
        result: {},
      };
    case 'expect_table_row_count_to_equal_other_table': {
      if (!tables || !Object.hasOwn(tables, k.other_table_name))
        throw new Error('Missing comparison table ' + k.other_table_name);
      const table = tables[k.other_table_name];
      const other = ('rows' in table ? batch(table.rows, table.columns) : batch(table)).rows.length;
      return observed(size === other, { self: size, other });
    }
    case 'expect_table_row_count_to_equal':
      return observed(size === k.value, size);
    case 'expect_table_column_count_to_equal':
      return observed(columns.length === k.value, columns.length);
    case 'expect_table_column_count_to_be_between':
      return measure(columns.length, k);
    case 'expect_table_row_count_to_be_between':
      return measure(size, k);
    case 'expect_table_columns_to_match_ordered_list': {
      const mismatched = [];
      for (let i = 0; i < Math.max(columns.length, k.column_list.length); i++) {
        if (columns[i] !== k.column_list[i])
          mismatched.push({
            'Expected Column Position': i,
            Expected: k.column_list[i] ?? null,
            Found: columns[i] ?? null,
          });
      }
      return observed(!mismatched.length, columns, mismatched.length ? { mismatched } : undefined);
    }
    case 'expect_table_columns_to_match_set': {
      const actual = new Set(columns);
      const expected = new Set(k.column_set);
      const missing = k.column_set.filter((c) => !actual.has(c)).sort();
      const unexpected = columns.filter((c) => !expected.has(c)).sort();
      const success = !missing.length && (!unexpected.length || k.exact_match === false);
      const mismatched = {
        ...(unexpected.length && { unexpected }),
        ...(missing.length && { missing }),
      };
      return observed(
        success,
        [...columns].sort(),
        unexpected.length || missing.length ? { mismatched } : undefined,
      );
    }
    case 'expect_column_values_to_be_of_type':
    case 'expect_column_values_to_be_in_type_list':
    case 'expect_column_type_to_be': {
      const requested = 'type_list' in k ? k.type_list : [k.type_];
      const data = column().present;
      if (
        data.length &&
        data.every((v) => typeof v === 'number') &&
        requested.every((t) => ['int64', 'float64'].includes(t))
      ) {
        const actual =
          data.length < size || data.some((v) => !Number.isInteger(v)) ? 'float64' : 'int64';
        return observed(requested.includes(actual), actual);
      }
      if (type !== 'expect_column_type_to_be') return undefined;
      const test = typeTest(k.type_);
      const types = new Set(data.map(kind));
      const actual =
        types.size === 0
          ? 'null'
          : types.size === 1
            ? kind(data[0])
            : data.every((v) => typeof v === 'number')
              ? 'number'
              : 'mixed';
      return observed(data.length > 0 && data.every(test), actual);
    }
    case 'expect_column_max_to_be_between':
      return measure(extreme(column().present, 1), k);
    case 'expect_column_min_to_be_between':
      return measure(extreme(column().present, -1), k);
    case 'expect_column_mean_to_be_between':
      return measure(column().mean, k);
    case 'expect_column_sum_to_be_between':
      return measure(column().sum, k);
    case 'expect_column_stdev_to_be_between': {
      const { deviation } = column().moments;
      if (deviation !== null && !Number.isFinite(deviation))
        throw new RangeError('Standard deviation exceeds numeric range');
      return measure(deviation, k);
    }
    case 'expect_column_median_to_be_between':
      return measure(quantile(column().sorted, 0.5), k);
    case 'expect_column_quantile_values_to_be_between': {
      const data = column().sorted;
      const { quantiles, value_ranges } = k.quantile_ranges;
      const results = quantiles.map((q) => {
        if (!data.length) return null;
        const pos = q * (data.length - 1),
          lo = Math.floor(pos),
          hi = Math.ceil(pos);
        switch (k.allow_relative_error) {
          case 'linear':
            return quantile(data, q);
          case 'lower':
            return data[lo];
          case 'higher':
            return data[hi];
          case 'midpoint':
            return interpolate(data[lo], data[hi], 0.5);
          default:
            return data[pos - lo === 0.5 && lo % 2 === 0 ? lo : Math.round(pos)];
        }
      });
      const success_details = results.map((v, i) => {
        const [low, high] = value_ranges[i];
        const close = (b: number | null) =>
          v !== null && b !== null && Math.abs(v - b) <= 1e-4 * Math.abs(b);
        return close(low) || close(high) || between(v, { min_value: low, max_value: high });
      });
      return observed(
        success_details.every(Boolean),
        { quantiles, values: results },
        { success_details },
      );
    }
    case 'expect_column_unique_value_count_to_be_between':
      return measure(column().counts.size, k);
    case 'expect_column_proportion_of_non_null_values_to_be_between':
      return measure(size ? column().present.length / size : 0, k);
    case 'expect_column_proportion_of_unique_values_to_be_between': {
      const data = column().present;
      return measure(data.length ? column().counts.size / data.length : 0, k);
    }
    case 'expect_column_most_common_value_to_be_in_set': {
      const entries = [...frequencies(column().present).values()];
      const max = entries.reduce((n, e) => Math.max(n, e.count), 0);
      const modes = entries
        .filter((e) => e.count === max)
        .map((e) => e.value)
        .sort(order);
      const allowed = new Set(k.value_set.map(key));
      return observed(
        (!!k.ties_okay || modes.length === 1) && modes.some((v) => allowed.has(key(v))),
        modes,
      );
    }
    case 'expect_column_distinct_values_to_be_in_set':
    case 'expect_column_distinct_values_to_contain_set':
    case 'expect_column_distinct_values_to_equal_set': {
      const actual = frequencies(column().present),
        expected = frequencies(k.value_set);
      const result: Metrics = { observed_value: null };
      const limit = format.partial_unexpected_count;
      const difference = (a: typeof actual, b: typeof actual) =>
        [...a.values()]
          .map((e) => e.value)
          .filter((v) => !b.has(key(v)))
          .sort(order);
      if (type !== 'expect_column_distinct_values_to_contain_set') {
        const extra = difference(actual, expected);
        result.unexpected_count = extra.length;
        if (limit && !format.exclude_unexpected_values)
          result.partial_unexpected_list = extra.slice(0, limit);
      }
      if (type !== 'expect_column_distinct_values_to_be_in_set') {
        const absent = difference(expected, actual);
        result.missing_count = absent.length;
        if (limit && !format.exclude_unexpected_values)
          result.partial_missing_list = absent.slice(0, limit);
      }
      return { success: !result.missing_count && !result.unexpected_count, result };
    }
  }
}
