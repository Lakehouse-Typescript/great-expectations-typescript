import type { QueryResults } from './comparison.ts';
import { batch, Domain, type Data } from './data.ts';
import { key, type ValueKey } from './values.ts';
import { aggregate } from './aggregate.ts';
import { mapCheck } from './map.ts';
import {
  parseSuite,
  resolve,
  type Severity,
  type Suite,
  type Rule,
  type Expectation,
} from './suite.ts';
import {
  percent,
  resultOptions,
  type ExpectationResult,
  type ResultFormat,
  type ValidationResult,
} from './results.ts';

export interface ValidationOptions {
  result_format?: ResultFormat;
  parameters?: Record<string, unknown>;
  queryResults?: QueryResults;
  tables?: Readonly<Record<string, Data>>;
  catch_exceptions?: boolean;
  only_return_failures?: boolean;
}
const levels: Severity[] = ['info', 'warning', 'critical'];
interface DomainPlan {
  last: number;
  columns: Map<string, number>;
  data?: Domain;
}
function inputs(rule: Rule) {
  const k = rule.kwargs;
  if ('column' in k) return [k.column];
  if ('column_A' in k) return [k.column_A, k.column_B];
  if ('column_list' in k) return k.column_list;
  return [];
}

// Track last use across interleaved checks. A validation over many columns
// should only retain projections and indexes that later checks still need.
function plan(expectations: readonly Expectation[], parameters: Record<string, unknown>) {
  const domains = new Map<ValueKey, DomainPlan>();
  return expectations.map((expectation, i) => {
    try {
      const rule = resolve(expectation, parameters, i);
      const condition = 'row_condition' in rule.kwargs ? rule.kwargs.row_condition : undefined;
      // Use the same typed keys as row comparisons, including bigint and text IDs.
      const id = key(condition);
      let domain = domains.get(id);
      if (!domain) {
        domain = { last: i, columns: new Map() };
        domains.set(id, domain);
      }
      const columns = inputs(rule);
      domain.last = i;
      for (const name of columns) domain.columns.set(name, i);
      return { rule, condition, domain, columns };
    } catch (error) {
      // Surface errors in suite order, including when catch_exceptions is false.
      return { error };
    }
  });
}
export function validate(
  input: Data,
  suite: Suite,
  options: ValidationOptions = {},
): ValidationResult {
  const data = 'rows' in input ? batch(input.rows, input.columns) : batch(input);
  const config = parseSuite(suite);
  const params = { ...config.suite_parameters, ...options.parameters };
  const format = resultOptions(options.result_format ?? 'SUMMARY');
  const tasks = plan(config.expectations, params);
  let maximum = -1;
  const results = config.expectations.map((expectation_config, i): ExpectationResult => {
    const task = tasks[i];
    try {
      if ('error' in task) throw task.error;
      const { rule, condition } = task;
      const domain = (task.domain.data ??= new Domain(data, condition));
      const { success, result } =
        aggregate(domain, rule, format, options) ?? mapCheck(domain, rule, format);
      if (!success)
        maximum = Math.max(maximum, levels.indexOf(expectation_config.severity ?? 'critical'));
      return {
        success,
        expectation_config,
        result: format.result_format === 'BOOLEAN_ONLY' ? {} : result,
        exception_info: {
          raised_exception: false,
          exception_message: null,
          exception_traceback: null,
        },
      };
    } catch (error) {
      if (options.catch_exceptions === false) throw error;
      maximum = 2;
      return {
        success: false,
        expectation_config,
        result: {},
        exception_info: {
          raised_exception: true,
          exception_message: error instanceof Error ? error.message : String(error),
          exception_traceback: null,
        },
      };
    } finally {
      if (task.domain) {
        const { domain, columns } = task;
        if (domain.last === i) domain.data = undefined;
        else
          for (const name of columns)
            if (domain.columns.get(name) === i) domain.data?.release(name);
      }
    }
  });
  const total = results.length;
  const failures = results.filter((r) => !r.success);
  const passed = total - failures.length;
  return {
    success: !failures.length,
    results: options.only_return_failures ? failures : results,
    statistics: {
      evaluated_expectations: total,
      successful_expectations: passed,
      unsuccessful_expectations: failures.length,
      success_percent: percent(passed, total),
    },
    meta: {
      expectation_suite_name: config.name,
      maximum_severity_failure: levels[maximum] ?? null,
      row_count: data.rows.length,
    },
  };
}
