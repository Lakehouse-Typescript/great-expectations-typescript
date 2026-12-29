import { key, missing, type ValueKey } from './values.ts';
import { mean, moments, numbers, sum } from './numbers.ts';

// A column belongs to one filtered domain in one run. Derived data is lazy so
// a schema-only validation never touches row values.
export class Column {
  readonly values: readonly unknown[];
  private presentValues?: readonly unknown[];
  private numericValues?: readonly number[];
  private sortedValues?: readonly number[];
  private valueCounts?: Map<ValueKey, number>;
  private total?: number;
  private average?: number | null;
  private statistics?: ReturnType<typeof moments>;

  constructor(values: readonly unknown[]) {
    this.values = values;
  }
  get present() {
    if (!this.presentValues)
      this.presentValues = this.values.some(missing)
        ? this.values.filter((v) => !missing(v))
        : this.values;
    return this.presentValues;
  }
  get numeric() {
    if (!this.numericValues) {
      // Most numeric columns can use their existing array directly.
      const values = this.present;
      this.numericValues = values.every(
        (v): v is number => typeof v === 'number' && Number.isFinite(v),
      )
        ? values
        : numbers(values);
    }
    return this.numericValues;
  }
  get sorted() {
    return (this.sortedValues ??= this.numeric.toSorted((a, b) => a - b));
  }
  get sum() {
    return (this.total ??= sum(this.numeric));
  }
  get mean() {
    if (this.average === undefined) this.average = mean(this.numeric);
    return this.average;
  }
  get moments() {
    return (this.statistics ??= moments(this.numeric, this.mean));
  }
  get counts(): ReadonlyMap<ValueKey, number> {
    if (!this.valueCounts) {
      const counts = new Map<ValueKey, number>();
      for (const value of this.values) {
        if (missing(value)) continue;
        const id = key(value);
        counts.set(id, (counts.get(id) ?? 0) + 1);
      }
      this.valueCounts = counts;
    }
    return this.valueCounts;
  }
}
