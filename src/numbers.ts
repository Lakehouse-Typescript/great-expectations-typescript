import { compare } from './values.ts';
interface Bounds {
  min_value?: number | bigint | string | null;
  max_value?: number | bigint | string | null;
  strict_min?: boolean;
  strict_max?: boolean;
}
export function between(
  value: unknown,
  { min_value: min, max_value: max, strict_min, strict_max }: Bounds,
) {
  if (value == null) return false;
  return (
    (min == null || (strict_min ? compare(value, min) > 0 : compare(value, min) >= 0)) &&
    (max == null || (strict_max ? compare(value, max) < 0 : compare(value, max) <= 0))
  );
}
export function numbers(values: readonly unknown[]): number[] {
  return values.map((v) => {
    if (typeof v === 'bigint' && Number.isSafeInteger(Number(v))) return Number(v);
    if (typeof v !== 'number' || !Number.isFinite(v))
      throw new TypeError('Expected a column of finite numbers');
    return v;
  });
}
// Neumaier summation, with a projection to avoid per-row temporary arrays.
function compensated(values: readonly number[], project?: (x: number) => number) {
  let total = 0,
    correction = 0;
  for (let i = 0; i < values.length; i++) {
    const v = project ? project(values[i]) : values[i];
    const next = total + v;
    correction += Math.abs(total) >= Math.abs(v) ? total - next + v : v - next + total;
    total = next;
  }
  return total + correction;
}

function reduce(values: readonly number[], divisor: number) {
  const total = compensated(values);
  if (Number.isFinite(total)) return total / divisor;

  // A partial sum may overflow even when cancellation or division makes the
  // final value representable. Scale by a power of two to preserve the mantissa.
  const scale = 2 ** Math.ceil(Math.log2(values.length));
  const result = (compensated(values, (v) => v / scale) / divisor) * scale;
  if (!Number.isFinite(result)) throw new RangeError('Sum exceeds numeric range');
  return result;
}
export function sum(values: readonly number[]) {
  return reduce(values, 1);
}
export function mean(values: readonly number[]) {
  if (!values.length) return null;
  if (values.every((x) => x === values[0])) return values[0];
  return reduce(values, values.length);
}

export function moments(values: readonly number[], average = mean(values)) {
  if (values.length < 2 || average === null) return { deviation: null, score: null };
  let magnitude = 0;
  for (const x of values) magnitude = Math.max(magnitude, Math.abs(x));
  if (magnitude === 0) return { deviation: 0, score: null };
  // Measure distances in units near the data. Squaring raw distances can
  // overflow, or underflow to zero for two genuinely different values.
  const unit = 2 ** Math.min(1023, Math.floor(Math.log2(magnitude)));
  const center = average / unit;
  const delta = (x: number) => x / unit - center;
  // When the true mean falls between adjacent doubles, keep its residual
  // separate. Adding it back to the rounded mean would lose it again.
  const residual = compensated(values, delta) / values.length;
  const centered = (x: number) => delta(x) - residual;
  const spread = Math.sqrt(compensated(values, (x) => centered(x) ** 2) / (values.length - 1));
  return {
    deviation: spread * unit,
    score: spread === 0 ? null : (x: number) => centered(x) / spread,
  };
}
export function interpolate(a: number, b: number, fraction: number) {
  if (a === b || fraction === 0) return a;
  if (fraction === 1) return b;
  // Same-sign endpoints have a finite difference, even at Number.MAX_VALUE.
  if (a < 0 === b < 0) return a + (b - a) * fraction;
  return a * (1 - fraction) + b * fraction;
}
export function quantile(sorted: readonly number[], q: number): number | null {
  if (!sorted.length) return null;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos),
    fraction = pos - lo;
  return interpolate(sorted[lo], sorted[Math.ceil(pos)], fraction);
}
