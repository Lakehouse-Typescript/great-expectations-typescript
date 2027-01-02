import { key, order } from './values.ts';
import { numbers, quantile, sum } from './numbers.ts';
import { frequencies, type Outcome } from './results.ts';
import type { Kwargs } from './suite.ts';

type Options = Kwargs<'expect_column_kl_divergence_to_be_less_than'>;
type Partition = NonNullable<Options['partition_object']>;
function divergence(
  observed: number[],
  expected: number[],
  threshold: number | null,
  details: Record<string, unknown>,
): Outcome {
  const scale = sum(expected);
  const distance = sumFiniteTerms(observed, expected, scale);
  return {
    success: threshold === null || distance <= threshold,
    result: { observed_value: Number.isFinite(distance) ? distance : null, details },
  };
}
function sumFiniteTerms(observed: number[], expected: number[], scale: number) {
  let total = 0;
  for (const [i, p] of observed.entries()) {
    if (p === 0) continue;
    if (!expected[i]) return Infinity;
    // A positive subnormal weight can overflow the ratio but has a finite log.
    const ratio = (p * scale) / expected[i];
    const logRatio =
      Number.isFinite(ratio) ? Math.log(ratio) : Math.log(p * scale) - Math.log(expected[i]);
    total += p * logRatio;
  }
  return Math.max(0, total);
}

function categorical(
  data: readonly unknown[],
  partition: Extract<Partition, { values: unknown[] }> | null,
  k: Options,
) {
  if (k.internal_weight_holdout) throw new Error('Use internal_weight_holdout with numeric bins');
  const counts = frequencies(data);
  const expected = new Set(partition?.values.map(key));
  const extra = [...counts.values()]
    .map((entry) => entry.value)
    .filter((v) => !expected.has(key(v)))
    .sort(order);
  const values = [...(partition?.values ?? []), ...extra];
  const p = values.map((v) => (counts.get(key(v))?.count ?? 0) / data.length);
  const reserve = extra.length ? (k.tail_weight_holdout ?? 0) : 0;
  const q = partition
    ? [
        ...partition.weights.map((w) => w * (1 - reserve)),
        ...extra.map(() => reserve / extra.length),
      ]
    : p;
  return divergence(p, q, k.threshold, {
    observed_partition: { values, weights: p },
    expected_partition: { values, weights: q },
  });
}

function automaticBins(xs: number[]) {
  const sorted = xs.toSorted((a, b) => a - b);
  const min = sorted[0],
    max = sorted[sorted.length - 1];
  if (min === max) return [min - 0.5, max + 0.5];
  const iqr = quantile(sorted, 0.75)! - quantile(sorted, 0.25)!;
  const width = (2 * iqr) / Math.cbrt(xs.length);
  const size = Math.ceil(Math.max(Math.log2(xs.length + 1), iqr < 1e-10 ? 0 : (max - min) / width));
  if (size > 1_000_000 || !Number.isFinite(size))
    throw new Error('Supply explicit bins for this data range');
  return Array.from({ length: size + 1 }, (_, i) =>
    i === size ? max : min + (max - min) * (i / size),
  );
}
function bucket(value: number, bins: number[]) {
  if (value < bins[0]) return 0;
  if (value > bins[bins.length - 1]) return bins.length;
  let left = 0,
    right = bins.length - 1;
  while (right - left > 1) {
    const mid = Math.floor((left + right) / 2);
    if (value < bins[mid]) right = mid;
    else left = mid;
  }
  return right;
}
export function distribution(data: readonly unknown[], k: Options) {
  const partition = k.partition_object;
  if (!data.length) return { success: false, result: { observed_value: null } };
  if (partition && 'values' in partition) return categorical(data, partition, k);
  if (k.bucketize_data === false) {
    if (partition) throw new Error('Numeric bins require bucketize_data');
    return categorical(data, null, k);
  }
  const xs = numbers(data);
  const bins = partition?.bins ?? automaticBins(xs);
  const tail = k.tail_weight_holdout ?? 0,
    internal = k.internal_weight_holdout ?? 0;
  if (tail && partition?.tail_weights)
    throw new Error('Choose tail_weights or tail_weight_holdout');
  if (internal + tail > 1) throw new Error('Total holdout exceeds one');
  const counts = Array.from({ length: bins.length + 1 }, () => 0);
  for (const x of xs) counts[bucket(x, bins)]++;
  const p = counts.map((count) => count / xs.length);
  const weights = partition?.weights ?? p.slice(1, -1);
  const empty = weights.filter((w) => w === 0).length;
  const adjusted = weights.map((w) => (w === 0 ? internal / empty : w * (1 - tail - internal)));
  const tails = partition?.tail_weights ?? [tail / 2, tail / 2];
  return divergence(p, [tails[0], ...adjusted, tails[1]], k.threshold, {
    observed_partition: { bins, weights: p.slice(1, -1), tail_weights: [p[0], p.at(-1)] },
    expected_partition: { bins, weights: adjusted, tail_weights: tails },
  });
}
