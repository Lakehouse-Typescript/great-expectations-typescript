"""Regenerate the local comparison fixture with Great Expectations 1.25.0."""

import json
import os
from pathlib import Path

os.environ["GX_ANALYTICS_ENABLED"] = "false"
import great_expectations as gx
import pandas as pd

assert gx.__version__ == "1.25.0"
context = gx.get_context(mode="ephemeral")
data = context.data_sources.add_pandas("shop").add_dataframe_asset(name="orders")
batch = data.add_batch_definition_whole_dataframe("all")
e = gx.expectations
rows = [
    dict(x=1, y=1, code="A1", date="2024-02-29", payload='{"n":1}'),
    dict(x=2, y=3, code="A2", date="2023-02-29", payload='{"n":"a"}'),
    dict(x=None, y=None, code="Z3", date="2020-01-01", payload="[]"),
    dict(x=1, y=1, code="B42", date="2021-12-10", payload='{"n":3}'),
    dict(x=20, y=0, code="AX", date="2020-02-30", payload="{}"),
]
suite = gx.ExpectationSuite(name="shop")
rules = [
    e.ExpectTableRowCountToEqual(value=5),
    e.ExpectTableRowCountToBeBetween(min_value=5, strict_min=True),
    e.ExpectTableColumnCountToEqual(value=4),
    e.ExpectTableColumnCountToBeBetween(max_value=6),
    e.ExpectTableColumnsToMatchOrderedList(
        column_list=["y", "x", "code", "date", "payload"]
    ),
    e.ExpectTableColumnsToMatchSet(column_set=["x", "y"], exact_match=False),
    e.ExpectColumnToExist(column="y", column_index=1),
    e.ExpectColumnValuesToBeNull(column="x"),
    e.ExpectColumnValuesToNotBeNull(column="x", mostly=0.8),
    e.ExpectColumnValuesToBeUnique(column="x"),
    e.ExpectColumnValuesToBeInSet(
        column="x", value_set=[1, 2], mostly=0.75, severity="warning"
    ),
    e.ExpectColumnValuesToNotBeInSet(column="x", value_set=[1]),
    e.ExpectColumnValuesToBeBetween(
        column="x", min_value=1, max_value=2, strict_min=True
    ),
    e.ExpectColumnValueLengthsToEqual(column="code", value=2),
    e.ExpectColumnValueLengthsToBeBetween(column="code", min_value=3),
    e.ExpectColumnValuesToBeIncreasing(column="x", strictly=True),
    e.ExpectColumnValuesToBeDecreasing(column="x"),
    e.ExpectColumnValuesToMatchRegex(column="code", regex="^A"),
    e.ExpectColumnValuesToNotMatchRegex(column="code", regex="^Z"),
    e.ExpectColumnValuesToMatchRegexList(
        column="code", regex_list=["A", "2"], match_on="all"
    ),
    e.ExpectColumnValuesToNotMatchRegexList(column="code", regex_list=["A", "2"]),
    e.ExpectColumnValuesToBeOfType(column="x", type_="float64"),
    e.ExpectColumnValuesToBeInTypeList(column="x", type_list=["float64"]),
    e.ExpectColumnTypeToBe(column="x", type_="float64"),
    e.ExpectColumnValuesToBeJsonParseable(column="payload"),
    e.ExpectColumnValuesToMatchJsonSchema(
        column="payload",
        json_schema={
            "type": "object",
            "properties": {"n": {"type": "number"}},
            "required": ["n"],
        },
    ),
    e.ExpectColumnValuesToBeDateutilParseable(column="date"),
    e.ExpectColumnKLDivergenceToBeLessThan(
        column="x",
        partition_object={"values": [1, 2, 20], "weights": [0.5, 0.25, 0.25]},
        threshold=0,
    ),
    e.ExpectColumnValuesToMatchStrftimeFormat(
        column="date", strftime_format="%Y-%m-%d"
    ),
    e.ExpectColumnValueZScoresToBeLessThan(column="x", threshold=1, double_sided=True),
    e.ExpectColumnValuesToNotBeOutliers(column="x"),
    e.ExpectColumnMinToBeBetween(column="x", min_value=1),
    e.ExpectColumnMaxToBeBetween(column="x", max_value=10),
    e.ExpectColumnMeanToBeBetween(column="x", max_value=6),
    e.ExpectColumnMedianToBeBetween(column="x", max_value=2),
    e.ExpectColumnSumToBeBetween(column="x", min_value=24),
    e.ExpectColumnStdevToBeBetween(column="x", max_value=3),
    e.ExpectColumnUniqueValueCountToBeBetween(column="x", min_value=3),
    e.ExpectColumnProportionOfUniqueValuesToBeBetween(column="x", min_value=0.8),
    e.ExpectColumnProportionOfNonNullValuesToBeBetween(column="x", min_value=0.8),
    e.ExpectColumnMostCommonValueToBeInSet(column="x", value_set=[1]),
    e.ExpectColumnDistinctValuesToBeInSet(column="x", value_set=[1, 2]),
    e.ExpectColumnDistinctValuesToContainSet(column="x", value_set=[2, 4]),
    e.ExpectColumnDistinctValuesToEqualSet(column="x", value_set=[1, 2, 4]),
    e.ExpectColumnQuantileValuesToBeBetween(
        column="x",
        quantile_ranges={
            "quantiles": [0.25, 0.5, 0.75],
            "value_ranges": [[1, 1], [1, 2], [2, 3]],
        },
    ),
    e.ExpectColumnPairValuesToBeEqual(column_A="x", column_B="y"),
    e.ExpectColumnPairValuesAToBeGreaterThanB(
        column_A="x", column_B="y", or_equal=True
    ),
    e.ExpectColumnPairValuesToBeInSet(
        column_A="x", column_B="y", value_pairs_set=[(1, 1), (2, 3)]
    ),
    e.ExpectCompoundColumnsToBeUnique(column_list=["x", "y"]),
    e.ExpectMulticolumnValuesToBeEqual(column_list=["x", "y"]),
    e.ExpectMulticolumnSumToEqual(column_list=["x", "y"], sum_total=2),
    e.ExpectSelectColumnValuesToBeUniqueWithinRecord(column_list=["x", "y"]),
]
for rule in rules:
    suite.add_expectation(rule)
config = suite.to_json_dict()
ctx_suite = context.suites.add(suite)
definition = gx.ValidationDefinition(name="shop", data=batch, suite=ctx_suite)
run = context.validation_definitions.add(definition).run(
    batch_parameters={"dataframe": pd.DataFrame(rows)}, result_format="COMPLETE"
)
results = {}
for r in run.to_json_dict()["results"]:
    name = r["expectation_config"]["type"]
    if r["exception_info"].get("raised_exception"):
        raise ValueError((name, r["exception_info"]))
    metrics = r["result"]
    results[name] = {"success": r["success"], "result": metrics}
out = Path(__file__).resolve().parents[1] / "test" / "reference.json"
out.write_text(
    json.dumps(
        dict(rows=rows, suite=config, results=results), indent=2, allow_nan=False
    )
    + "\n"
)
