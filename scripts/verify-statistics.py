"""Cross-check the installed JS API with Python's standard-library statistics."""

import json
import math
from pathlib import Path
import random
import statistics
import subprocess


def samples():
    rng = random.Random(946)
    for index in range(600):
        unit = math.ldexp(1.0, rng.randint(-1010, 1000))
        n = rng.randint(2, 64)
        if index % 3 == 0:
            yield [unit * rng.uniform(-1, 1) for _ in range(n)]
        elif index % 3 == 1:
            yield [unit + math.ulp(unit) * rng.randrange(-50, 51) for _ in range(n)]
        else:
            yield [unit * rng.uniform(0.1, 1) for _ in range(n)]


batches = list(samples())
script = """
import { readFileSync } from 'node:fs';
import { ExpectationSuite, validate, fromColumns } from 'great-expectations-typescript';
const suite = new ExpectationSuite('measurements')
  .add('expect_column_mean_to_be_between', {column: 'x', min_value: -Number.MAX_VALUE})
  .add('expect_column_stdev_to_be_between', {column: 'x', min_value: 0});
const observations = JSON.parse(readFileSync(0, 'utf8')).map(x => {
  const run = validate(fromColumns({x}), suite, {catch_exceptions: false});
  if (!run.success) throw new Error('A numeric check failed');
  return run.results.map(r => r.result.observed_value);
});
console.log(JSON.stringify(observations));
"""
output = subprocess.check_output(
    ["node", "--input-type=module", "-e", script],
    input=json.dumps(batches),
    text=True,
    cwd=Path(__file__).resolve().parents[1],
)
largest = 0
for i, (values, actual) in enumerate(zip(batches, json.loads(output), strict=True)):
    reference = [statistics.mean(values), statistics.stdev(values)]
    for expected, observed in zip(reference, actual, strict=True):
        if not math.isclose(expected, observed, rel_tol=1e-14):
            raise ValueError(f"Batch {i} expected {expected}, got {observed}")
        if expected:
            largest = max(largest, abs((observed - expected) / expected))
print(f"{len(batches)} batches passed. Largest relative error {largest:.3g}.")
