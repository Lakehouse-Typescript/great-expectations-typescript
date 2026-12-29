import { batch, type Data } from './data.ts';
import { cell, key, order, type ValueKey } from './values.ts';
import type { Kwargs } from './suite.ts';
import type { Format, Outcome } from './results.ts';

export interface QueryResults {
  base: Readonly<Record<string, Data>>;
  comparisons: Readonly<Record<string, Readonly<Record<string, Data>>>>;
}

function group(input: Data) {
  const { rows, columns } = 'rows' in input ? batch(input.rows, input.columns) : batch(input);
  const groups = new Map<ValueKey, { values: unknown[]; count: number }>();
  for (const row of rows) {
    const values = columns.map((col) => cell(row, col));
    const id = key(values);
    const group = groups.get(id);
    if (group) group.count++;
    else groups.set(id, { values, count: 1 });
  }
  return { groups, columns, size: rows.length };
}

type Groups = ReturnType<typeof group>;
function difference(a: Groups, b: Groups) {
  const rows: unknown[][] = [];
  for (const [id, item] of a.groups) {
    const matches = b.groups.get(id)?.count ?? 0;
    for (let count = matches; count < item.count; count++) rows.push(item.values);
  }
  return rows
    .sort(order)
    .map((tuple) => Object.fromEntries(a.columns.map((c, i) => [c, tuple[i]])));
}
export function compareQueries(
  k: Kwargs<'expect_query_results_to_match_comparison'>,
  format: Format,
  saved?: QueryResults,
): Outcome {
  const { base_query, comparison_query, comparison_data_source_name: source } = k;
  if (!saved?.base || !Object.hasOwn(saved.base, base_query))
    throw new Error('Supply saved results for the base query');
  if (
    !saved.comparisons ||
    !Object.hasOwn(saved.comparisons, source) ||
    !Object.hasOwn(saved.comparisons[source], comparison_query)
  )
    throw new Error('Supply saved comparison results for ' + source);
  const base = group(saved.base[base_query]);
  const comparison = group(saved.comparisons[source][comparison_query]);
  const size = Math.max(base.size, comparison.size);
  let matches = 0;
  for (const [id, item] of base.groups)
    matches += Math.min(item.count, comparison.groups.get(id)?.count ?? 0);
  const fraction = size ? matches / size : 1;
  const details =
    format.result_format === 'COMPLETE' && !format.exclude_unexpected_values
      ? {
          missing_rows: difference(comparison, base),
          unexpected_rows: difference(base, comparison),
        }
      : undefined;
  return {
    success: fraction >= (k.mostly ?? 1),
    result: {
      unexpected_count: size - matches,
      unexpected_percent: (1 - fraction) * 100,
      ...(details && { details }),
    },
  };
}
