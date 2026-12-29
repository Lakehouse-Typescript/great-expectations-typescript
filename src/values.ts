export type Row = Readonly<Record<string, unknown>>;
export function missing(v: unknown): v is null | undefined {
  return v == null || Number.isNaN(v);
}
export function cell(row: object, column: string): unknown {
  const v = Object.hasOwn(row, column) ? (row as Row)[column] : null;
  return missing(v) ? null : v;
}

export type ValueKey = string | number | bigint | boolean | null;

// Prefix composite keys with a reserved character. Native Map keys keep numeric
// IDs allocation-free, and escaping that character separates literal strings.
export function key(value: unknown): ValueKey {
  if (missing(value)) return null;
  switch (typeof value) {
    case 'number':
    case 'boolean':
      return value;
    case 'bigint':
      return Number.isSafeInteger(Number(value)) ? Number(value) : value;
    case 'string':
      return value.startsWith('\0') ? '\0' + value : value;
    case 'object':
      return '\0' + JSON.stringify(canonical(value, new Set()));
    default:
      throw new TypeError('Expected a data value');
  }
}

// Encode the tree once. Re-encoding a JSON string at every level doubles the
// escaping work for each enclosing record.
function canonical(value: unknown, path: Set<object>): unknown {
  if (missing(value)) return null;
  if (typeof value !== 'object') {
    const scalar = key(value);
    if (typeof scalar === 'bigint') return ['integer', String(scalar)];
    if (typeof scalar === 'number' && !Number.isFinite(scalar)) return ['number', String(scalar)];
    return scalar;
  }
  if (value instanceof Date) return ['date', value.toISOString()];
  if (value instanceof ArrayBuffer)
    return ['binary', 'ArrayBuffer', Array.from(new Uint8Array(value))];
  if (path.has(value)) throw new TypeError('Circular data value');
  path.add(value);
  let result: unknown;
  if (Array.isArray(value)) result = ['array', value.map((item) => canonical(item, path))];
  else if (ArrayBuffer.isView(value))
    result = [
      'binary',
      Object.prototype.toString.call(value),
      Array.from(new Uint8Array(value.buffer, value.byteOffset, value.byteLength)),
    ];
  else {
    if (Object.prototype.toString.call(value) !== '[object Object]')
      throw new TypeError('Expected a record, array, date or binary value');
    result = [
      'record',
      Object.keys(value)
        .sort()
        .map((k) => [k, canonical((value as Row)[k], path)]),
    ];
  }
  path.delete(value);
  return result;
}

export function compare(a: unknown, b: unknown): number {
  if (a instanceof Date && b instanceof Date) return a.getTime() - b.getTime();
  if (
    ((typeof a === 'number' || typeof a === 'bigint') &&
      (typeof b === 'number' || typeof b === 'bigint')) ||
    (typeof a === 'string' && typeof b === 'string')
  )
    return a < b ? -1 : a > b ? 1 : 0;
  return NaN;
}
export function order(a: unknown, b: unknown): number {
  if (missing(a) || missing(b)) return Number(missing(b)) - Number(missing(a));
  if (Array.isArray(a) && Array.isArray(b)) {
    for (let i = 0; i < Math.min(a.length, b.length); i++) {
      const delta = order(a[i], b[i]);
      if (delta) return delta;
    }
    return a.length - b.length;
  }
  const diff = compare(a, b);
  if (!Number.isNaN(diff)) return diff;
  const x = key(a),
    y = key(b);
  const left = typeof x + ':' + String(x),
    right = typeof y + ':' + String(y);
  return left < right ? -1 : left > right ? 1 : 0;
}
export function requireColumns(columns: readonly string[], needed: readonly string[]) {
  for (const name of needed)
    if (!columns.includes(name)) throw new Error('Missing column ' + JSON.stringify(name));
}
