# Great Expectations TypeScript - Run reusable data quality checks

Validate an incoming batch of orders, identify the rows that need attention, and rerun the same checks on the next delivery. Write a suite in TypeScript or load Great Expectations (GX) suite JSON. Run it locally with Node.js, in a browser bundle, or from the command line.

Node.js 22.15+ · ESM · [Quick start](#try-the-example) · [Install from source](#install-from-source) · [CLI](#run-a-suite-from-the-terminal) · [Guide](docs/guide.md) · [Expectations](docs/catalog.md) · [Compatibility](docs/compatibility.md) · [Ecosystem](https://github.com/Lakehouse-Typescript/lakehouse-ecosystem-docs) · [Apache 2.0](LICENSE) · [Notice](NOTICE)

## Try the example

From a checkout, install the dependencies and run the [orders checkpoint](examples/orders.mjs).

```sh
npm ci
npm run demo
```

The demo checks three [orders](examples/orders.json) against six [expectations](examples/orders.suite.json). It prints `orders · 6/6 passed · 3 rows` followed by the individual results.

## Find duplicate order IDs

After building, save this example as `orders.mjs` in the project directory and run `node orders.mjs`.

```js
import { ExpectationSuite, validate } from 'great-expectations-typescript';

const orders = [
  { id: 'A101', total: 29 },
  { id: 'A102', total: 15 },
  { id: 'A101', total: 47 },
];

const suite = new ExpectationSuite('orders')
  .add('expect_column_values_to_not_be_null', { column: 'id' })
  .add('expect_column_values_to_be_unique', { column: 'id' })
  .add('expect_column_values_to_be_between', { column: 'total', min_value: 0 });

const run = validate(orders, suite, { result_format: 'COMPLETE' });
console.log(run.statistics.successful_expectations);       // 2
console.log(run.results[1].result.unexpected_index_list);  // [0, 2]
```

Both copies of A101 appear in the result. Positions start at zero and refer to the original batch, including when a check selects a subset of rows.

## Run a suite from the terminal

Run the orders suite from the repository root. Add `--failures-only` for a shorter report or `--json` to read the result in a script.

```sh
npm run build
node dist/cli.js validate examples/orders.suite.json examples/orders.json
node dist/cli.js validate examples/orders.suite.json examples/orders.json --html > orders.html
node dist/cli.js list
```

Use `node dist/cli.js --help` for all report options or `node dist/cli.js --version` to check the build.

[Install from source](#install-from-source) to use this checkout in another project. The installed command is `gx-ts`.

| Input | Entry point |
| --- | --- |
| Records and named columns | `validate(rows, suite)` or `validate(fromColumns(columns), suite)` |
| Arrow table or record batch | `fromArrow(table)` with `arrow-typescript` |
| JSON, JSON Lines, CSV and Parquet | `readData(path)` from `great-expectations-typescript/node` |
| GX suite object or file | `parseSuite(object)` or `await readSuite(path)` |
| Several validations and follow-up actions | `await runCheckpoint(checkpoint)` |

The [guide](docs/guide.md) covers result formats, file inputs, parameters, named tables, query comparisons and checkpoints. The [compatibility notes](docs/compatibility.md) describe the 59 supported names and how to reproduce the Python comparisons.

This independent project follows [Great Expectations Core](https://github.com/great-expectations/great_expectations). The validation engine runs in JavaScript. Python is used to regenerate reference fixtures.

## Install from source

### Run the local CLI

After `npm install` and `npm run build` in the repository root, use these commands to see the options and version for `gx-ts`.

```sh
npm run --silent cli -- --help
npm run --silent cli -- --version
```

### Test the npm archive

Pack the checkout and install the archive in a temporary project. The final command prints the version of `gx-ts` from that project.

```sh
npm install
app=$(mktemp -d)
npm pack --silent --pack-destination "$app"
npm --prefix "$app" install "$app"/*.tgz
"$app/node_modules/.bin/gx-ts" --version
```
