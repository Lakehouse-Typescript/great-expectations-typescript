import { readFileSync, writeFileSync } from 'node:fs';
import { expectationTypes, parseSuite } from 'great-expectations-typescript';

const entries = new Map();
for (const file of ['reference', 'sql-reference']) {
  const input = JSON.parse(
    readFileSync(new URL('../test/' + file + '.json', import.meta.url), 'utf8'),
  );
  for (const e of parseSuite(input.suite).expectations) entries.set(e.type, e.kwargs);
}
entries.set('expect_multicolumn_values_to_be_unique', { column_list: ['x', 'y'] });
const rows = expectationTypes.toSorted().map((type) => {
  if (!entries.has(type)) throw new Error('Add an example for ' + type);
  const example = JSON.stringify(entries.get(type)).replaceAll('|', '\\|');
  return '| `' + type + '` | `' + example + '` |';
});
const text = [
  '# Expectation catalog',
  '',
  'Use each name and example argument object with `suite.add(type, kwargs)`. Replace the example column names with your own. See the [guide](guide.md) for parameters and data sources.',
  '',
  '| Expectation | Example kwargs |',
  '| --- | --- |',
  ...rows,
  '',
].join('\n');
const file = new URL('../docs/catalog.md', import.meta.url);
if (process.argv.includes('--check')) {
  if (readFileSync(file, 'utf8') !== text)
    throw new Error('Refresh the catalog with npm run catalog');
} else writeFileSync(file, text);
