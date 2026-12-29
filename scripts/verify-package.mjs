import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const cwd = await mkdtemp(join(tmpdir(), 'gx-package-'));
const run = (command, args, options = {}) =>
  execFileSync(command, args, { cwd, encoding: 'utf8', ...options });
try {
  const filename = execFileSync('npm', ['pack', '--silent', '--pack-destination', cwd], {
    encoding: 'utf8',
  })
    .trim()
    .split('\n')
    .at(-1);
  await writeFile(join(cwd, 'package.json'), JSON.stringify({ type: 'module', private: true }));
  run('npm', ['install', '--ignore-scripts', '--no-audit', '--no-fund', join(cwd, filename)]);
  await writeFile(
    join(cwd, 'use.ts'),
    `
import {ExpectationSuite,validate,type Suite} from 'great-expectations-typescript';
import {parseCsv} from 'great-expectations-typescript/node';
const suite:Suite=new ExpectationSuite('store').add('expect_column_values_to_be_in_set',{column:'id',value_set:['a']});
const result=validate(parseCsv('id\\na'),suite);
if(!result.success)throw new Error('Expected success');
if(false){
 // @ts-expect-error a column is required
 new ExpectationSuite('store').add('expect_column_values_to_be_unique',{});
 // @ts-expect-error thresholds are numeric
 new ExpectationSuite('store').add('expect_column_values_to_be_unique',{column:'id',mostly:'a'});
 // @ts-expect-error catch misspelled arguments
 new ExpectationSuite('store').add('expect_table_row_count_to_equal',{value:1,mostly:0});
}
`,
  );
  run(resolve('node_modules/.bin/tsc'), [
    '--strict',
    '--target',
    'ES2022',
    '--module',
    'NodeNext',
    '--noEmit',
    'use.ts',
  ]);
  run(process.execPath, ['--experimental-strip-types', 'use.ts']);
  const output = run(join(cwd, 'node_modules/.bin/gx-ts'), [
    'validate',
    resolve('examples/orders.suite.json'),
    resolve('examples/orders.json'),
    '--json',
  ]);
  assert.equal(JSON.parse(output).success, true);
  const bundle = await build({
    absWorkingDir: cwd,
    stdin: {
      contents: `import {ExpectationSuite,validate,renderHtml} from "great-expectations-typescript";
const s=new ExpectationSuite("web").add("expect_column_values_to_be_unique",{column:"id"});
const r=validate([{id:"A"},{id:"A"}],s);
const stats=new ExpectationSuite("stats")
 .add("expect_column_mean_to_be_between",{column:"x",min_value:0})
 .add("expect_column_stdev_to_be_between",{column:"x",min_value:1e-200})
 .add("expect_column_median_to_be_between",{column:"x",min_value:0});
const measurements=validate([{x:1e-200},{x:0},{x:-1e-200}],stats);
if (!measurements.success) throw new Error("Browser statistics failed");
document.body.innerHTML=renderHtml(r);
document.body.dataset.check=String(r.results[0].result.unexpected_count);`,
      resolveDir: cwd,
    },
    bundle: true,
    minify: true,
    write: false,
    platform: 'browser',
  });
  console.log('Installed package, strict TypeScript, executable and browser bundle passed.');
  if (process.env.CHROME_BIN) {
    const html = join(cwd, 'browser.html');
    await writeFile(
      html,
      '<!doctype html><body><script>' +
        bundle.outputFiles[0].text.replaceAll('</script', '<\\/script') +
        '</script></body>',
    );
    const dom = run(
      process.env.CHROME_BIN,
      [
        '--headless',
        '--disable-gpu',
        '--no-first-run',
        '--disable-background-networking',
        '--user-data-dir=' + join(cwd, 'browser'),
        '--dump-dom',
        'file://' + html,
      ],
      { stdio: ['ignore', 'pipe', 'pipe'], timeout: 30000 },
    );
    assert.match(dom, /data-check="2"/);
    assert.match(dom, /2 unexpected of 2 evaluated/);
    console.log('Browser validation and report passed.');
  }
} finally {
  await rm(cwd, { recursive: true, force: true, maxRetries: 4 });
}
