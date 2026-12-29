import { Ajv } from 'ajv';
import addFormats, { type FormatsPlugin } from 'ajv-formats';

export function jsonTest(schema?: Record<string, unknown>) {
  if (schema?.$async) throw new Error('Use a synchronous JSON Schema');
  const validator = schema
    ? (addFormats as unknown as FormatsPlugin)(
        new Ajv({ strictTypes: false, ownProperties: true }),
      ).compile(schema)
    : undefined;
  return (value: unknown) => {
    if (typeof value !== 'string') return false;
    let parsed: unknown;
    try {
      parsed = JSON.parse(value);
    } catch {
      return false;
    }
    return validator ? validator(parsed) === true : true;
  };
}
function escape(c: string) {
  return c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
function like(pattern: string, escapeChar?: string | null) {
  let source = '^',
    escaped = false;
  for (const ch of pattern) {
    if (escaped) {
      source += escape(ch);
      escaped = false;
    } else if (ch === escapeChar) escaped = true;
    else source += ch === '%' ? '.*' : ch === '_' ? '.' : escape(ch);
  }
  if (escaped) throw new Error('Incomplete LIKE escape');
  return new RegExp(source + '$', 'su');
}
export function patternTest(
  patterns: string[],
  isLike: boolean,
  negative: boolean,
  all = false,
  escapeChar?: string | null,
) {
  const expressions = patterns.map((p) => (isLike ? like(p, escapeChar) : new RegExp(p, 'u')));
  return (v: unknown) =>
    typeof v === 'string' &&
    negative !== (all ? expressions.every((r) => r.test(v)) : expressions.some((r) => r.test(v)));
}

const tokens: Record<string, string> = {
  Y: '[0-9]{4}',
  y: '[0-9]{2}',
  m: '0?[1-9]|1[0-2]',
  d: '0?[1-9]|[12][0-9]|3[01]',
  H: '[01]?[0-9]|2[0-3]',
  M: '[0-5]?[0-9]',
  S: '[0-5]?[0-9]',
  f: '[0-9]{1,6}',
  I: '0?[1-9]|1[0-2]',
  p: '[AaPp][Mm]',
  z: 'Z|[+-](?:[01][0-9]|2[0-3]):?[0-5][0-9]',
};
export function dateTest(format: string) {
  let source = '^';
  const used = new Set<string>();
  for (let i = 0; i < format.length; i++) {
    const ch = format[i];
    if (ch !== '%') {
      source += escape(ch);
      continue;
    }
    const token = format[++i];
    if (token === '%') {
      source += '%';
      continue;
    }
    if (!Object.hasOwn(tokens, token) || used.has(token))
      throw new Error('Unsupported or repeated date directive %' + token);
    used.add(token);
    source += '(?<' + token + '>' + tokens[token] + ')';
  }
  const pattern = new RegExp(source + '$', 'u');
  return (v: unknown) => {
    if (typeof v !== 'string') return false;
    const match = pattern.exec(v);
    if (!match) return false;
    const { Y, y, m, d } = match.groups ?? {};
    const year = Y ? Number(Y) : y ? Number(y) + (Number(y) > 68 ? 1900 : 2000) : 1900;
    const month = Number(m ?? 1);
    const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
    return (
      year > 0 &&
      Number(d ?? 1) <= [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1]
    );
  };
}

export function kind(v: unknown): string {
  if (Array.isArray(v)) return 'array';
  if (v instanceof Date) return 'date';
  if (typeof v === 'number' && Number.isInteger(v)) return 'integer';
  return typeof v;
}
export function typeTest(expected: string) {
  switch (expected.toLowerCase()) {
    case 'str':
    case 'string':
      return (v: unknown) => typeof v === 'string';
    case 'int':
    case 'integer':
    case 'int64':
    case 'int32':
    case 'long':
      return (v: unknown) => Number.isInteger(v) || typeof v === 'bigint';
    case 'float':
    case 'double':
    case 'float32':
    case 'float64':
    case 'number':
      return (v: unknown) => typeof v === 'number' && Number.isFinite(v);
    case 'bool':
    case 'boolean':
      return (v: unknown) => typeof v === 'boolean';
    case 'date':
    case 'datetime':
    case 'datetime64':
      return (v: unknown) => v instanceof Date && Number.isFinite(v.getTime());
    case 'list':
    case 'array':
      return Array.isArray;
    case 'dict':
    case 'object':
      return (v: unknown) => kind(v) === 'object' && v !== null;
    case 'bigint':
      return (v: unknown) => typeof v === 'bigint';
    default:
      throw new Error('Unsupported data type ' + expected);
  }
}

const calendarDate = dateTest('%Y-%m-%d');
const monthNames = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
];
export function flexibleDate(value: unknown) {
  if (typeof value !== 'string') throw new Error('Date parsing expects strings');
  const input = value.trim().toLowerCase();
  // Keep calendar validation independent of the host timezone and Date.parse rollover.
  const time =
    /(?:t|\s+)([01]?\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:\s*(am|pm))?(?:\s*(?:z|utc|gmt|[+-](?:[01]\d|2[0-3]):?[0-5]\d))?$/u.exec(
      input,
    );
  if (time?.[2] && Number(time[1]) > 12) return false;
  const date = time ? input.slice(0, time.index) : input;
  const iso =
    /^(\d{4})(\d{2})(\d{2})$/.exec(date) ?? /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(date);
  if (iso) return calendarDate([iso[1], iso[2], iso[3]].join('-'));
  const numeric = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(date);
  if (numeric) {
    const [, a, b, y] = numeric;
    return calendarDate(Number(a) > 12 ? [y, b, a].join('-') : [y, a, b].join('-'));
  }
  const parts = date.replace(/(\d)(st|nd|rd|th)\b/g, '$1').split(/[,\s-]+/);
  if (parts.length !== 3) return false;
  const month = monthNames.findIndex((n) => parts.includes(n) || parts.includes(n.slice(0, 3)));
  if (month === -1) return false;
  const day = parts.find((p) => /^\d{1,2}$/.test(p)),
    year = parts.find((p) => /^\d{4}$/.test(p));
  return !!year && !!day && calendarDate([year, month + 1, day].join('-'));
}
