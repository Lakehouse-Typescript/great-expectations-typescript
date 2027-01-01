// Run `npm run demo` from the repository root.

import { fileURLToPath } from 'node:url';
import { renderText, runCheckpoint } from 'great-expectations-typescript';
import { readSuite, readData } from 'great-expectations-typescript/node';

const local = (file) => fileURLToPath(new URL(file, import.meta.url));
const suite = await readSuite(local('orders.suite.json'));
const run = await runCheckpoint({
  name: 'order import',
  validations: [{ name: 'orders', suite, data: () => readData(local('orders.json')) }],
  actions: [{ run: (result) => console.log(renderText(result.run_results.orders)) }],
});
if (!run.success) process.exitCode = 1;
