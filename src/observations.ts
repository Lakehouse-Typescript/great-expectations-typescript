import { compare } from './values.ts';
import type { Outcome } from './results.ts';

export function observed(
  success: boolean,
  observed_value: unknown,
  details?: Record<string, unknown>,
): Outcome {
  return { success, result: { observed_value, ...(details && { details }) } };
}

export function extreme(values: readonly unknown[], direction: number) {
  let best: unknown = null;
  for (const v of values) {
    if (typeof v !== 'number' && typeof v !== 'string' && typeof v !== 'bigint')
      throw new Error('Expected numbers or strings');
    if (best !== null && Number.isNaN(compare(v, best))) throw new Error('Incomparable values');
    if (best === null || direction * compare(v, best) > 0) best = v;
  }
  return best as number | string | bigint | null;
}
