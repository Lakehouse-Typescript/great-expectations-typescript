import { z } from 'zod';
import { compare, key } from './values.ts';

const name = z.string().trim().min(1);
const field = z.string().min(1);
const names = z
  .array(field)
  .refine((xs) => new Set(xs).size === xs.length, 'Expected distinct column names');
const count = z.number().int().nonnegative();
const fraction = z.number().min(0).max(1);
const numericBound = z.union([z.number(), z.bigint()]);
const ordered = z.union([numericBound, z.string()]);
const scalar = z.union([ordered, z.boolean(), z.null()]);
const comparison = z.enum(['==', '!=', '<', '<=', '>', '>=']);
const reference = z.strictObject({ name: field });
type Reference = z.infer<typeof reference>;
type Operator = z.infer<typeof comparison>;
type Scalar = z.infer<typeof scalar>;
export type Condition =
  | { type: 'and' | 'or'; conditions: Condition[] }
  | { type: 'nullity'; column: Reference; is_null: boolean }
  | { type: 'column_comparison'; column: Reference; operator: Operator; other_column: Reference }
  | { type: 'comparison'; column: Reference; operator: Operator; parameter: Exclude<Scalar, null> }
  | { type: 'comparison'; column: Reference; operator: 'IN' | 'NOT_IN'; parameter: Scalar[] };
const condition: z.ZodType<Condition> = z.lazy(() =>
  z.union([
    z.strictObject({ type: z.enum(['and', 'or']), conditions: z.array(condition).min(1) }),
    z.strictObject({ type: z.literal('nullity'), column: reference, is_null: z.boolean() }),
    z.strictObject({
      type: z.literal('column_comparison'),
      column: reference,
      operator: comparison,
      other_column: reference,
    }),
    z.strictObject({
      type: z.literal('comparison'),
      column: reference,
      operator: comparison,
      parameter: z.union([ordered, z.boolean()]),
    }),
    z.strictObject({
      type: z.literal('comparison'),
      column: reference,
      operator: z.enum(['IN', 'NOT_IN']),
      parameter: z.array(scalar),
    }),
  ]),
);
const domain = { row_condition: condition.optional() };
const column = { ...domain, column: field };
const map = { ...column, mostly: fraction.optional() };
const pair = {
  ...domain,
  column_A: field,
  column_B: field,
  mostly: fraction.optional(),
  ignore_row_if: z
    .enum(['both_values_are_missing', 'either_value_is_missing', 'neither'])
    .optional(),
};
const multi = {
  ...domain,
  column_list: names.refine((a) => a.length > 0, 'Expected at least one column'),
  mostly: fraction.optional(),
  ignore_row_if: z.enum(['all_values_are_missing', 'any_value_is_missing', 'never']).optional(),
};
const bounds = <S extends z.ZodType>(value: S) => ({
  min_value: value.nullish(),
  max_value: value.nullish(),
  strict_min: z.boolean().optional(),
  strict_max: z.boolean().optional(),
});
const likePattern = {
  ...map,
  escape: z
    .string()
    .refine((x) => [...x].length === 1, 'Expected a single escape character')
    .nullish(),
};
const strings = z.array(z.string()).min(1);
const values = { value_set: z.array(scalar) };
const numeric = { ...column, ...bounds(numericBound) };
const match = { match_on: z.enum(['any', 'all']).optional() };
const quantiles = z
  .strictObject({
    quantiles: z.array(fraction).min(1),
    value_ranges: z.array(z.tuple([z.number().nullable(), z.number().nullable()])),
  })
  .refine(
    (q) =>
      q.quantiles.length === q.value_ranges.length &&
      q.value_ranges.every(([a, b]) => a === null || b === null || a <= b),
    'Supply one ordered range per quantile',
  );

const weights = z.array(fraction).min(1);
const partition = z
  .union([
    z
      .strictObject({ values: z.array(scalar).min(1), weights })
      .refine(
        (p) =>
          p.values.length === p.weights.length &&
          new Set(p.values.map(key)).size === p.values.length,
        'Expected one weight per distinct value',
      ),
    z
      .strictObject({
        bins: z.array(z.number()).min(2),
        weights,
        tail_weights: z.tuple([fraction, fraction]).optional(),
      })
      .refine(
        (p) =>
          p.bins.length === p.weights.length + 1 && p.bins.every((v, i) => !i || v > p.bins[i - 1]),
        'Expected increasing bin boundaries and one weight per interval',
      ),
  ])
  .refine(
    (p) =>
      Math.abs(
        [...p.weights, ...('tail_weights' in p ? (p.tail_weights ?? []) : [])].reduce(
          (a, b) => a + b,
          0,
        ) - 1,
      ) < 1e-8,
    'Partition probabilities must sum to one',
  );

const shapes = {
  expect_query_results_to_match_comparison: {
    base_query: field,
    comparison_query: field,
    comparison_data_source_name: field,
    mostly: fraction.optional(),
  },
  expect_column_kl_divergence_to_be_less_than: {
    ...column,
    partition_object: partition.nullable(),
    threshold: z.number().nonnegative().nullable(),
    bucketize_data: z.boolean().optional(),
    internal_weight_holdout: fraction.optional(),
    tail_weight_holdout: fraction.optional(),
  },
  expect_column_values_to_be_dateutil_parseable: map,
  expect_table_row_count_to_equal_other_table: { ...domain, other_table_name: field },
  expect_table_row_count_to_equal: { ...domain, value: count },
  expect_table_row_count_to_be_between: { ...domain, ...bounds(count) },
  expect_table_column_count_to_equal: { value: count },
  expect_table_column_count_to_be_between: bounds(count),
  expect_table_columns_to_match_ordered_list: { column_list: names },
  expect_table_columns_to_match_set: { column_set: names, exact_match: z.boolean().optional() },
  expect_column_to_exist: { column: field, column_index: count.nullish() },
  expect_column_values_to_be_null: map,
  expect_column_values_to_not_be_null: map,
  expect_column_values_to_be_unique: map,
  expect_column_values_to_be_in_set: { ...map, ...values },
  expect_column_values_to_not_be_in_set: { ...map, ...values },
  expect_column_values_to_be_between: { ...map, ...bounds(ordered) },
  expect_column_value_lengths_to_equal: { ...map, value: count },
  expect_column_value_lengths_to_be_between: { ...map, ...bounds(count) },
  expect_column_values_to_be_increasing: { ...map, strictly: z.boolean().optional() },
  expect_column_values_to_be_decreasing: { ...map, strictly: z.boolean().optional() },
  expect_column_values_to_match_regex: { ...map, regex: z.string() },
  expect_column_values_to_not_match_regex: { ...map, regex: z.string() },
  expect_column_values_to_match_regex_list: { ...map, regex_list: strings, ...match },
  expect_column_values_to_not_match_regex_list: { ...map, regex_list: strings },
  expect_column_values_to_match_like_pattern: { ...likePattern, like_pattern: z.string() },
  expect_column_values_to_not_match_like_pattern: { ...likePattern, like_pattern: z.string() },
  expect_column_values_to_match_like_pattern_list: {
    ...likePattern,
    like_pattern_list: strings,
    ...match,
  },
  expect_column_values_to_not_match_like_pattern_list: {
    ...likePattern,
    like_pattern_list: strings,
  },
  expect_column_values_to_be_of_type: { ...map, type_: field },
  expect_column_values_to_be_in_type_list: { ...map, type_list: strings },
  expect_column_type_to_be: { ...column, type_: field },
  expect_column_values_to_be_json_parseable: map,
  expect_column_values_to_match_json_schema: {
    ...map,
    json_schema: z.record(z.string(), z.unknown()),
  },
  expect_column_values_to_match_strftime_format: { ...map, strftime_format: field },
  expect_column_value_z_scores_to_be_less_than: {
    ...map,
    threshold: z.number(),
    double_sided: z.boolean(),
  },
  expect_column_values_to_not_be_outliers: {
    ...map,
    method: z.enum(['std', 'iqr']).optional(),
    multiplier: z.number().nonnegative().optional(),
  },
  expect_column_min_to_be_between: { ...column, ...bounds(ordered) },
  expect_column_max_to_be_between: { ...column, ...bounds(ordered) },
  expect_column_mean_to_be_between: numeric,
  expect_column_median_to_be_between: numeric,
  expect_column_sum_to_be_between: numeric,
  expect_column_stdev_to_be_between: numeric,
  expect_column_unique_value_count_to_be_between: { ...column, ...bounds(count) },
  expect_column_proportion_of_unique_values_to_be_between: { ...column, ...bounds(fraction) },
  expect_column_proportion_of_non_null_values_to_be_between: { ...column, ...bounds(fraction) },
  expect_column_most_common_value_to_be_in_set: {
    ...column,
    ...values,
    ties_okay: z.boolean().nullish(),
  },
  expect_column_distinct_values_to_be_in_set: { ...column, ...values },
  expect_column_distinct_values_to_contain_set: { ...column, ...values },
  expect_column_distinct_values_to_equal_set: { ...column, ...values },
  expect_column_quantile_values_to_be_between: {
    ...column,
    quantile_ranges: quantiles,
    allow_relative_error: z
      .union([z.literal(false), z.enum(['lower', 'higher', 'nearest', 'midpoint', 'linear'])])
      .optional(),
  },
  expect_column_pair_values_to_be_equal: pair,
  expect_column_pair_values_a_to_be_greater_than_b: { ...pair, or_equal: z.boolean().optional() },
  expect_column_pair_values_to_be_in_set: {
    ...pair,
    value_pairs_set: z.array(z.tuple([scalar, scalar])),
  },
  expect_compound_columns_to_be_unique: multi,
  expect_multicolumn_values_to_be_unique: multi,
  expect_multicolumn_values_to_be_equal: multi,
  expect_multicolumn_sum_to_equal: { ...multi, sum_total: z.number() },
  expect_select_column_values_to_be_unique_within_record: multi,
};
type Shapes = typeof shapes;
export type ExpectationType = keyof Shapes;
export const expectationTypes: readonly ExpectationType[] = Object.freeze(
  Object.keys(shapes) as ExpectationType[],
);
export type Kwargs<K extends ExpectationType> = z.output<z.ZodObject<Shapes[K]>>;
export type Rule = { [K in ExpectationType]: { type: K; kwargs: Kwargs<K> } }[ExpectationType];
const parameter = z.strictObject({ $PARAMETER: name });
export type Parameter = z.infer<typeof parameter>;
type Bindable<T> = { [K in keyof T]: T[K] | Parameter };
export const severity = z.enum(['info', 'warning', 'critical']);
export type Severity = z.infer<typeof severity>;
const metadata = z.record(z.string(), z.unknown());
const annotations = {
  meta: metadata.optional(),
  id: z.string().nullish(),
  notes: z.union([z.string(), z.array(z.string())]).nullish(),
};
const entry = z.strictObject({
  ...annotations,
  type: field.optional(),
  expectation_type: field.optional(),
  kwargs: metadata,
  severity: severity.optional(),
});
const suite = z.strictObject({
  ...annotations,
  name: name.optional(),
  expectation_suite_name: name.optional(),
  expectations: z.array(entry),
  evaluation_parameters: metadata.optional(),
  suite_parameters: metadata.optional(),
  data_asset_type: z.string().nullish(),
  ge_cloud_id: z.string().nullish(),
});
export type ExpectationOptions = Pick<z.infer<typeof entry>, 'severity' | 'meta' | 'id' | 'notes'>;
export type Expectation = {
  [K in ExpectationType]: { type: K; kwargs: Bindable<Kwargs<K>> } & ExpectationOptions;
}[ExpectationType];
export interface Suite extends Pick<
  z.infer<typeof suite>,
  'meta' | 'id' | 'notes' | 'suite_parameters'
> {
  name: string;
  expectations: readonly Expectation[];
}

export class ConfigurationError extends Error {
  override name = 'ConfigurationError';
}
export function read<T>(schema: z.ZodType<T>, input: unknown, path: string): T {
  const parsed = schema.safeParse(input);
  if (parsed.success) return parsed.data;
  const issue = parsed.error.issues[0];
  throw new ConfigurationError([path, ...issue.path].join('.') + ' ' + issue.message);
}
function checkBounds(args: Record<string, unknown>, path: string) {
  const { min_value: a, max_value: b } = args;
  if (a == null && b == null) throw new ConfigurationError(path + ' needs min_value or max_value');
  if (a != null && b != null && !(compare(a, b) <= 0)) {
    throw new ConfigurationError(path + ' expected comparable min_value <= max_value');
  }
}
function check(
  type: string,
  kwargs: Record<string, unknown>,
  path: string,
  params?: Record<string, unknown>,
) {
  if (!Object.hasOwn(shapes, type))
    throw new ConfigurationError(path + ' unsupported expectation ' + type);
  const shape: z.ZodRawShape = shapes[type as ExpectationType];
  const args: Record<string, unknown> = {};
  let pending = false;
  for (const key of Object.keys(kwargs)) {
    if (!Object.hasOwn(shape, key))
      throw new ConfigurationError(path + ' unsupported argument ' + key);
  }
  for (const [key, schema] of Object.entries(shape)) {
    let value = Object.hasOwn(kwargs, key) ? kwargs[key] : undefined;
    if (value && typeof value === 'object' && Object.hasOwn(value, '$PARAMETER')) {
      const ref = read(parameter, value, path + '.' + key);
      if (!params) {
        pending = true;
        args[key] = ref;
        continue;
      }
      if (!Object.hasOwn(params, ref.$PARAMETER))
        throw new ConfigurationError(path + ' missing parameter ' + ref.$PARAMETER);
      value = params[ref.$PARAMETER];
    }
    const result = read(schema as z.ZodType, value, path + '.' + key);
    if (result !== undefined) args[key] = result;
  }
  if (!pending && 'min_value' in shape) {
    checkBounds(args, path);
  }
  return { type, kwargs: args };
}
export function resolve(e: Expectation, params: Record<string, unknown>, index: number): Rule {
  return check(e.type, e.kwargs, 'expectations[' + index + '].' + e.type, params) as Rule;
}
export function parseSuite(input: unknown): Suite {
  const {
    name,
    expectation_suite_name,
    expectations,
    evaluation_parameters,
    suite_parameters,
    data_asset_type: _asset,
    ge_cloud_id: _cloud,
    ...extra
  } = read(suite, input, 'suite');
  if (name && expectation_suite_name && name !== expectation_suite_name)
    throw new ConfigurationError('Conflicting suite names');
  const title = name ?? expectation_suite_name;
  if (!title) throw new ConfigurationError('Expected a suite name');
  const defaults = suite_parameters ?? evaluation_parameters;
  return {
    ...extra,
    name: title,
    ...(defaults && { suite_parameters: defaults }),
    expectations: expectations.map(({ type, expectation_type, kwargs, ...options }, i) => {
      const path = 'expectations[' + i + ']';
      if (type && expectation_type && type !== expectation_type)
        throw new ConfigurationError(path + ' conflicting types');
      return {
        ...options,
        ...check(
          type ?? expectation_type ?? '',
          kwargs,
          path + '.' + (type ?? expectation_type ?? 'type'),
        ),
      } as Expectation;
    }),
  };
}

export class ExpectationSuite implements Suite {
  readonly name: string;
  readonly expectations: Expectation[] = [];
  constructor(name: string) {
    this.name = read(z.string().trim().min(1), name, 'name');
  }
  add<K extends ExpectationType>(
    type: K,
    kwargs: Bindable<Kwargs<NoInfer<K>>>,
    options: ExpectationOptions = {},
  ): this {
    const { expectations } = parseSuite({
      name: this.name,
      expectations: [{ ...options, type, kwargs }],
    });
    this.expectations.push(expectations[0]);
    return this;
  }
  toJSON(): Suite {
    return parseSuite({ name: this.name, expectations: this.expectations });
  }
}

export type { Operator as ComparisonOperator };
