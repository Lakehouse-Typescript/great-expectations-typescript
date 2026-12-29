"""Regenerate GX SQL comparisons with a temporary SQLite database."""

import json
import os
import sqlite3
import tempfile
from pathlib import Path

os.environ["GX_ANALYTICS_ENABLED"] = "false"
import great_expectations as gx
from great_expectations import expectations as e

assert gx.__version__ == "1.25.0"
context = gx.get_context(mode="ephemeral")
suite = gx.ExpectationSuite(name="inventory")
base = "SELECT code FROM inventory"
comparison = "SELECT item FROM catalog"
rules = [
    e.ExpectColumnValuesToMatchLikePattern(column="code", like_pattern="A%"),
    e.ExpectColumnValuesToNotMatchLikePattern(column="code", like_pattern="%X"),
    e.ExpectColumnValuesToMatchLikePatternList(
        column="code", like_pattern_list=["A%", "B%"]
    ),
    e.ExpectColumnValuesToNotMatchLikePatternList(
        column="code", like_pattern_list=["A%", "B%"]
    ),
    e.ExpectTableRowCountToEqualOtherTable(other_table_name="catalog"),
    e.ExpectQueryResultsToMatchComparison(
        base_query=base,
        comparison_query=comparison,
        comparison_data_source_name="archive",
        mostly=0.5,
    ),
]
for rule in rules:
    suite.add_expectation(rule)
config = suite.to_json_dict()
with tempfile.TemporaryDirectory() as directory:
    database = Path(directory) / "inventory.db"
    connection = sqlite3.connect(database)
    connection.row_factory = sqlite3.Row
    connection.executescript("""
        CREATE TABLE inventory (code TEXT);
        INSERT INTO inventory VALUES ('A1'), ('A1'), ('B42'), ('AX'), ('Z3');
        CREATE TABLE catalog (item TEXT);
        INSERT INTO catalog VALUES ('A1'), ('B42'), ('AX'), ('C5');
    """)
    rows = [dict(row) for row in connection.execute(base)]
    other = [dict(row) for row in connection.execute(comparison)]
    connection.close()
    uri = f"sqlite:///{database}"
    source = context.data_sources.add_sqlite(name="shop", connection_string=uri)
    context.data_sources.add_sqlite(name="archive", connection_string=uri)
    asset = source.add_table_asset(name="inventory", table_name="inventory")
    batch = asset.add_batch_definition_whole_table(name="all")
    definition = gx.ValidationDefinition(
        name="inventory", data=batch, suite=context.suites.add(suite)
    )
    run = context.validation_definitions.add(definition).run(result_format="COMPLETE")
    results = {}
    for r in run.to_json_dict()["results"]:
        name = r["expectation_config"]["type"]
        if r["exception_info"].get("raised_exception"):
            raise ValueError((name, r["exception_info"]["exception_message"]))
        # SQL query text and backend row locators are engine-specific.
        metrics = {k: v for k, v in r["result"].items() if "index" not in k}
        results[name] = {"success": r["success"], "result": metrics}
    options = dict(
        tables={"catalog": other},
        queryResults={
            "base": {base: rows},
            "comparisons": {"archive": {comparison: other}},
        },
    )
    out = Path(__file__).resolve().parents[1] / "test" / "sql-reference.json"
    out.write_text(
        json.dumps(
            dict(rows=rows, suite=config, options=options, results=results), indent=2
        )
        + "\n"
    )
