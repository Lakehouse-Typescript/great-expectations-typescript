import type { Domain } from './data.ts';
import type { Column } from './column.ts';
import { compare, key, missing } from './values.ts';
import { between, numbers, quantile, sum } from './numbers.ts';
import { flexibleDate, jsonTest, dateTest, patternTest, typeTest } from './patterns.ts';
import { Failures, frequencies, mapResult, type Format, type Outcome } from './results.ts';
import type { Rule } from './suite.ts';

type Test = (v: unknown) => boolean;
function columnTest(rule: Rule, data: Column): Test {
  const { type, kwargs: k } = rule;

  switch (type) {
    case 'expect_column_values_to_be_null':
      return missing;
    case 'expect_column_values_to_not_be_null':
      return (v) => !missing(v);
    case 'expect_column_values_to_be_between':
      return (v) => between(v, k);
    case 'expect_column_value_lengths_to_equal':
      return (v) => typeof v === 'string' && [...v].length === k.value;
    case 'expect_column_value_lengths_to_be_between':
      return (v) => typeof v === 'string' && between([...v].length, k);
    case 'expect_column_values_to_be_unique': {
      const counts = data.counts;
      return (v) => counts.get(key(v)) === 1;
    }
    case 'expect_column_values_to_be_in_set':
    case 'expect_column_values_to_not_be_in_set': {
      const allowed = new Set(k.value_set.map(key));
      return (v) => allowed.has(key(v)) === (type === 'expect_column_values_to_be_in_set');
    }
    case 'expect_column_values_to_be_increasing':
    case 'expect_column_values_to_be_decreasing': {
      let previous: unknown = null;
      const direction = type === 'expect_column_values_to_be_increasing' ? 1 : -1;
      return (v) => {
        const delta = compare(v, previous) * direction;
        const pass = previous === null || (k.strictly ? delta > 0 : delta >= 0);
        previous = v;
        return pass;
      };
    }
    case 'expect_column_values_to_match_regex':
      return patternTest([k.regex], false, false);
    case 'expect_column_values_to_not_match_regex':
      return patternTest([k.regex], false, true);
    case 'expect_column_values_to_match_regex_list':
      return patternTest(k.regex_list, false, false, k.match_on === 'all');
    case 'expect_column_values_to_not_match_regex_list':
      return patternTest(k.regex_list, false, true);
    case 'expect_column_values_to_match_like_pattern':
      return patternTest([k.like_pattern], true, false, false, k.escape);
    case 'expect_column_values_to_not_match_like_pattern':
      return patternTest([k.like_pattern], true, true, false, k.escape);
    case 'expect_column_values_to_match_like_pattern_list':
      return patternTest(k.like_pattern_list, true, false, k.match_on === 'all', k.escape);
    case 'expect_column_values_to_not_match_like_pattern_list':
      return patternTest(k.like_pattern_list, true, true, false, k.escape);
    case 'expect_column_values_to_be_of_type':
      return typeTest(k.type_);
    case 'expect_column_values_to_be_in_type_list': {
      const types = k.type_list.map(typeTest);
      return (v) => types.some((f) => f(v));
    }
    case 'expect_column_values_to_be_dateutil_parseable':
      return flexibleDate;
    case 'expect_column_values_to_match_strftime_format':
      return dateTest(k.strftime_format);
    case 'expect_column_values_to_be_json_parseable':
      return jsonTest();
    case 'expect_column_values_to_match_json_schema':
      return jsonTest(k.json_schema);
    case 'expect_column_value_z_scores_to_be_less_than': {
      const { score: standardize } = data.moments;
      if (!standardize) return () => true;
      return (v) => {
        const score = standardize(Number(v));
        return k.double_sided ? Math.abs(score) < Math.abs(k.threshold) : score < k.threshold;
      };
    }
    case 'expect_column_values_to_not_be_outliers': {
      const scale = k.multiplier ?? 1.5;
      if (k.method === 'std') {
        const { score } = data.moments;
        if (!score) return () => true;
        return (v) => (scale === 0 ? score(Number(v)) === 0 : Math.abs(score(Number(v))) < scale);
      }
      const xs = data.sorted;
      const a = quantile(xs, 0.25),
        b = quantile(xs, 0.75);
      if (a === null || b === null) return () => true;
      const width = (b - a) * scale;
      return (v) => between(v, { min_value: a - width, max_value: b + width });
    }
    default:
      throw new Error('Expected a column check, got ' + type);
  }
}

function tupleTest(rule: Rule, tuples: Iterable<unknown[]>): (tuple: unknown[]) => boolean {
  const { type, kwargs: k } = rule;
  switch (type) {
    case 'expect_multicolumn_values_to_be_unique':
    case 'expect_compound_columns_to_be_unique': {
      const counts = frequencies(tuples);
      return (vs) => counts.get(key(vs))?.count === 1;
    }
    case 'expect_multicolumn_values_to_be_equal':
    case 'expect_column_pair_values_to_be_equal':
      return (vs) => vs.every((v) => key(v) === key(vs[0]));
    case 'expect_select_column_values_to_be_unique_within_record':
      return (vs) => new Set(vs.map(key)).size === vs.length;
    case 'expect_multicolumn_sum_to_equal':
      return (vs) => !vs.some(missing) && sum(numbers(vs)) === k.sum_total;
    case 'expect_column_pair_values_a_to_be_greater_than_b':
      return ([a, b]) => (k.or_equal ? compare(a, b) >= 0 : compare(a, b) > 0);
    case 'expect_column_pair_values_to_be_in_set': {
      const allowed = new Set(k.value_pairs_set.map(key));
      return (vs) => allowed.has(key(vs));
    }
    default:
      throw new Error('Expected a tuple check, got ' + type);
  }
}

export function mapCheck(domain: Domain, rule: Rule, format: Format): Outcome {
  const k = rule.kwargs;
  const failures = new Failures(format);
  let considered = 0;
  if ('column' in k)
    return columnCheck(domain, rule, format, k.column, ('mostly' in k ? k.mostly : undefined) ?? 1);
  if (!('column_A' in k) && !('column_list' in k)) throw new Error('Expected a map expectation');
  const pair = 'column_A' in k;
  const names = pair ? [k.column_A, k.column_B] : k.column_list;
  const columns = names.map((c) => domain.column(c).values);
  const tupleAt = (i: number) => columns.map((values) => values[i]);
  function* tuples() {
    for (let i = 0; i < domain.size; i++) yield tupleAt(i);
  }
  const test = tupleTest(rule, tuples());
  const ignore = ('ignore_row_if' in k ? k.ignore_row_if : undefined) ?? 'all_values_are_missing';
  // Reuse one tuple while scanning. Only sampled failures need a materialized copy.
  const vs = columns.map((): unknown => null);
  for (let i = 0; i < domain.size; i++) {
    for (let j = 0; j < columns.length; j++) vs[j] = columns[j][i];
    if (ignore === 'both_values_are_missing' || ignore === 'all_values_are_missing') {
      if (vs.every(missing)) continue;
    } else if (ignore === 'either_value_is_missing' || ignore === 'any_value_is_missing') {
      if (vs.some(missing)) continue;
    }
    considered++;
    if (!test(vs)) failures.add(i);
  }
  return mapResult(domain, format, {
    mostly: ('mostly' in k ? k.mostly : undefined) ?? 1,
    considered,
    failures,
    columns: names,
    valueAt: (i) =>
      pair ? tupleAt(i) : Object.fromEntries(names.map((name, j) => [name, columns[j][i]])),
    countAt: tupleAt,
  });
}

function columnCheck(
  domain: Domain,
  rule: Rule,
  format: Format,
  column: string,
  mostly: number,
): Outcome {
  const data = domain.column(column);
  const values = data.values;
  const test = columnTest(rule, data);
  const nullCheck =
    rule.type === 'expect_column_values_to_be_null' ||
    rule.type === 'expect_column_values_to_not_be_null';
  const failures = new Failures(format);
  let considered = 0;
  for (let i = 0; i < values.length; i++) {
    if (!nullCheck && missing(values[i])) continue;
    considered++;
    if (!test(values[i])) failures.add(i);
  }
  return mapResult(domain, format, {
    mostly,
    considered,
    failures,
    columns: [column],
    valueAt: (i) => values[i],
    nullCheck,
  });
}
