# Great Expectations Core compatibility

[Project overview](../README.md) · [Quick start](../README.md#try-the-example) · [CLI](../README.md#run-a-suite-from-the-terminal) · [Guide](guide.md)

[Reference comparisons](#reference-comparisons) · [Suite interchange](#suite-interchange) · [Evaluation details](#evaluation-details) · [Repeated checks and numeric precision](#repeated-checks-and-numeric-precision) · [Verify a checkout](#verify-a-checkout)

The local engine follows [GX Core 1.25.0](https://pypi.org/project/great-expectations/1.25.0/). The [catalog](catalog.md) lists each expectation with a working argument object. Use `expectationTypes` in JavaScript or `gx-ts list` in the terminal.

## Reference comparisons

| Source | Cases | Compared fields |
| --- | ---: | --- |
| GX on pandas | 52 | Pass or fail and the complete metrics object for each fixture |
| GX on SQLite | 6 | Pass or fail and complete metrics apart from engine-specific index fields |
| Local alias | 1 | Composite uniqueness with all duplicate occurrences flagged |

Each reference case exercises one configuration and dataset. The TypeScript tests also exercise custom options and boundary cases. The engine keeps suite order, reports original row positions and adds local run metadata. Python contexts, cloud stores and execution graphs belong to the upstream platform.

## Suite interchange

Use `parseSuite` with JSON objects containing `name`, `expectations` and optional `meta`, `notes`, `id` and `suite_parameters`. An expectation has `type`, `kwargs` and optional annotations or severity. The reader recognizes legacy `expectation_suite_name`, `expectation_type` and `evaluation_parameters` fields. Serialization uses current names. Named parameter references take the form `{ "$PARAMETER": "floor" }`. Compute expressions in the caller and pass their values as parameters.

Use structured GX conditions for row selection. Apply SQL or dataframe expression strings in the source system before loading the batch. The local query comparison accepts saved results, compares every supplied row and leaves query execution to the data source. For GX's 200-row query window, pass the same ordered window on each side.

## Evaluation details

- Missing values include absent fields, null, undefined and NaN. A check for null or non-null evaluates every selected row. Other column map checks use the nonmissing population. Map checks with zero eligible rows pass. Use a row-count or completeness check to require data.
- `mostly` accepts a fraction from 0 to 1 inclusive. Pair checks skip rows with both values missing by default. Multicolumn checks skip rows with all values missing. `ignore_row_if` selects the other GX policies.
- Uniqueness flags every occurrence of a duplicate. `expect_multicolumn_values_to_be_unique` is an alias for `expect_compound_columns_to_be_unique`. For distinct fields within one row, use `expect_select_column_values_to_be_unique_within_record`.
- Ranges use inclusive bounds by default. `strict_min` and `strict_max` open the endpoints. Numeric aggregates use JavaScript numbers, compensated summation and sample standard deviation. Very large bigint IDs support comparison and uniqueness. Numeric aggregation accepts bigint inputs within the safe integer range.
- Quantiles default to nearest rank with ties rounded to an even index, matching the GX pandas provider. Interpolation choices include `linear`, `lower`, `higher`, `midpoint` and `nearest`. IQR outlier checks use linear quartiles and inclusive fences.
- KL divergence uses natural logarithms. Provide categorical values with weights or finite bin edges with one weight per interval. The final bin includes its upper endpoint. An infinite divergence appears as a null observation and fails a finite threshold. Use an explicit partition for reproducible drift checks.
- String lengths count Unicode code points. Regex checks use JavaScript Unicode expressions. LIKE checks are case-sensitive and support `%`, `_` and a single explicit escape character. JSON Schema checks parse JSON strings and use Ajv's draft-07 validator with formats. Use trusted suite definitions for regular expressions and schemas.
- For dates, the flexible parser supports full numeric dates, English month names and common ISO timestamps. Python dateutil accepts a broader grammar. For a fixed contract, use `strftime_format` with `%Y`, `%y`, `%m`, `%d`, `%H`, `%I`, `%p`, `%M`, `%S`, `%f`, `%z` and `%%`.
- Type checks use JavaScript values and familiar aliases such as `str`, `int`, `float`, `bool`, `dict` and `list`. For numeric columns requested as `int64` or `float64`, nullable or fractional numbers imply `float64`. Native JavaScript values carry less type metadata than pandas or SQL columns.

## Repeated checks and numeric precision

A validation shares projected values, sorted numeric data, frequencies and summary statistics within each filtered population. It releases each column after its final check. Every validation starts fresh, including consecutive checkpoint runs over a changed batch. Checks preserve suite order and the original row positions.

Standard deviation and z-scores use scaled distances and retain the rounding residual of the mean. This keeps small variations measurable even when squaring an unscaled distance would underflow. A deviation beyond JavaScript's finite range produces a captured execution error. Standardized distances remain usable independently.

For uniqueness and tuple comparisons, records compare by sorted field names and values. Array order matters. Dates compare by instant, and binary buffers and views compare by type and bytes. Supply acyclic records and arrays for structured cells. A circular value, Map or Set produces an execution error when used as a comparison key.

## Verify a checkout

```sh
npm ci
npm run typecheck
npm run lint
npm test
npm run demo
npm run verify:package
npm run stress
npm run stress:repeated
```

The package check installs a fresh archive in a temporary directory and verifies consumer types, the executable and browser bundling. Set `CHROME_BIN` to a Chrome executable to run the browser check as well. The stress check validates 250,000 synthetic rows by default. The repeated-check benchmark runs 18 checks on one unsorted column with 250,000 values. Run `node scripts/stress.mjs 500000` to choose a different size for the first benchmark. These commands run locally.

Run `python3 scripts/verify-statistics.py` after building for a separate numerical comparison. It uses Python 3.10+ and its standard library to check means and sample standard deviations across 600 seeded datasets.

The committed JSON references keep the regular test run self-contained. To regenerate them in a dedicated Python 3.12 environment, run the following commands.

```sh
python -m pip install great-expectations==1.25.0 pandas==3.1.2 sqlalchemy==2.1.10
python scripts/reference.py
python scripts/sql-reference.py
npm run catalog
npm test
```

Review fixture changes alongside the [GX source](https://github.com/great-expectations/great_expectations/tree/1.25.0/great_expectations/expectations) and [result format guide](https://docs.greatexpectations.io/docs/core/trigger_actions_based_on_results/choose_a_result_format/).
