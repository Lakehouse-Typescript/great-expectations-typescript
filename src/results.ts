import { z } from 'zod';
import { cell, key, order, requireColumns, type ValueKey } from './values.ts';
import type { Domain } from './data.ts';
import { read, type Expectation, type Severity } from './suite.ts';

const format = z.enum(['BOOLEAN_ONLY', 'BASIC', 'SUMMARY', 'COMPLETE']);
const settings = z.strictObject({
  result_format: format.optional(),
  partial_unexpected_count: z.number().int().nonnegative().optional(),
  unexpected_index_column_names: z.array(z.string().min(1)).min(1).optional(),
  include_unexpected_rows: z.boolean().optional(),
  exclude_unexpected_values: z.boolean().optional(),
  return_unexpected_index_query: z.boolean().optional(),
});
export type ResultFormat = z.infer<typeof format> | z.infer<typeof settings>;
export function resultOptions(input: ResultFormat) {
  const options = read(
    settings,
    typeof input === 'string' ? { result_format: input } : input,
    'result_format',
  );
  return {
    ...options,
    result_format: options.result_format ?? 'SUMMARY',
    partial_unexpected_count: options.partial_unexpected_count ?? 20,
  };
}
export type Format = ReturnType<typeof resultOptions>;
export interface Metrics {
  observed_value?: unknown;
  details?: Record<string, unknown>;
  element_count?: number;
  missing_count?: number;
  missing_percent?: number | null;
  unexpected_count?: number;
  unexpected_percent?: number | null;
  unexpected_percent_total?: number | null;
  unexpected_percent_nonmissing?: number | null;
  partial_missing_list?: unknown[];
  partial_unexpected_list?: unknown[];
  partial_unexpected_index_list?: unknown[];
  partial_unexpected_counts?: { value: unknown; count: number }[];
  unexpected_list?: unknown[];
  unexpected_index_list?: unknown[];
  unexpected_index_column_names?: string[];
  unexpected_index_query?: string;
  unexpected_rows?: object[];
}
export interface Outcome {
  success: boolean;
  result: Metrics;
}
export interface ExpectationResult extends Outcome {
  expectation_config: Expectation;
  exception_info: {
    raised_exception: boolean;
    exception_message: string | null;
    exception_traceback: null;
  };
}
export interface ValidationResult {
  success: boolean;
  results: ExpectationResult[];
  statistics: {
    evaluated_expectations: number;
    successful_expectations: number;
    unsuccessful_expectations: number;
    success_percent: number | null;
  };
  meta: {
    expectation_suite_name: string;
    maximum_severity_failure: Severity | null;
    row_count: number;
  };
}
export function percent(count: number, total: number) {
  return total ? (count / total) * 100 : null;
}
export function frequencies(values: Iterable<unknown>) {
  const counts = new Map<ValueKey, { value: unknown; count: number }>();
  for (const value of values) {
    const k = key(value),
      entry = counts.get(k);
    if (entry) entry.count++;
    else counts.set(k, { value, count: 1 });
  }
  return counts;
}
export class Failures {
  readonly positions: number[] = [];
  readonly limit: number;
  count = 0;
  constructor(options: Format) {
    this.limit =
      options.result_format === 'BOOLEAN_ONLY'
        ? 0
        : options.result_format === 'COMPLETE'
          ? Infinity
          : options.partial_unexpected_count;
  }
  add(position: number) {
    this.count++;
    if (this.positions.length < this.limit) this.positions.push(position);
  }
}
interface MapOutcome {
  considered: number;
  failures: Failures;
  mostly: number;
  columns: string[];
  valueAt: (position: number) => unknown;
  countAt?: (position: number) => unknown;
  nullCheck?: boolean;
}
export function mapResult(domain: Domain, options: Format, stats: MapOutcome): Outcome {
  const { considered, mostly, columns, valueAt, nullCheck, countAt = valueAt } = stats;
  const { count: n, positions: failures } = stats.failures;
  const total = domain.size;
  const success = considered === 0 || (considered - n) / considered >= mostly;
  const {
    result_format: level,
    partial_unexpected_count: limit,
    unexpected_index_column_names: names,
  } = options;
  if (level === 'BOOLEAN_ONLY') return { success, result: {} };
  const result: Metrics = {
    element_count: total,
    unexpected_count: n,
    unexpected_percent: percent(n, considered),
  };
  if (!nullCheck) {
    result.missing_count = total - considered;
    result.missing_percent = percent(total - considered, total);
    result.unexpected_percent_total = percent(n, total);
    result.unexpected_percent_nonmissing = percent(n, considered);
  }
  const sample = failures.slice(0, limit);
  const rowAt = (i: number) => domain.rows[domain.sourceIndex(i)];
  if (names) {
    requireColumns(domain.columns, names);
    if (!nullCheck) result.unexpected_index_column_names = names;
  }
  const indexFields = names && (options.exclude_unexpected_values ? names : [...columns, ...names]);
  const indexAt = (i: number) =>
    indexFields
      ? Object.fromEntries(indexFields.map((k) => [k, cell(rowAt(i), k)]))
      : domain.sourceIndex(i);
  if (options.include_unexpected_rows && !options.exclude_unexpected_values)
    result.unexpected_rows = sample.slice(0, 200).map(rowAt);
  if (!options.exclude_unexpected_values) result.partial_unexpected_list = sample.map(valueAt);
  if (level === 'BASIC') return { success, result };
  if (limit > 0) {
    result.partial_unexpected_index_list = sample.map(indexAt);
    if (!options.exclude_unexpected_values) {
      const counts = frequencies(failures.map(countAt));
      result.partial_unexpected_counts = [...counts.values()]
        .sort((a, b) => b.count - a.count || order(a.value, b.value))
        .slice(0, limit);
    }
  }
  if (level === 'COMPLETE') {
    if (!options.exclude_unexpected_values) result.unexpected_list = failures.map(valueAt);
    result.unexpected_index_list = failures.map(indexAt);
    if (options.return_unexpected_index_query !== false)
      result.unexpected_index_query =
        'df.filter(items=[' + failures.map((i) => domain.sourceIndex(i)).join(', ') + '], axis=0)';
  }
  return { success, result };
}
