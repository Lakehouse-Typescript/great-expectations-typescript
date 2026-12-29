import type { ValidationResult, ExpectationResult } from './results.ts';

export function toJson(value: unknown): string {
  const text = JSON.stringify(value, (_, x) => (typeof x === 'bigint' ? x.toString() : x), 2);
  if (text === undefined) throw new TypeError('Expected a JSON value');
  return text;
}
function escape(text: string) {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}
function label(r: ExpectationResult) {
  const { type, kwargs } = r.expectation_config;
  let target = '';
  if ('column' in kwargs) target = String(kwargs.column);
  if ('column_A' in kwargs) target = [kwargs.column_A, kwargs.column_B].join(', ');
  if ('column_list' in kwargs && Array.isArray(kwargs.column_list))
    target = kwargs.column_list.join(', ');
  return type.slice(7).replaceAll('_', ' ') + (target ? ' (' + target + ')' : '');
}
function summary(r: ExpectationResult) {
  if (r.exception_info.raised_exception)
    return r.exception_info.exception_message ?? 'Execution error';
  const m = r.result;
  if (m.element_count != null)
    return (
      String(m.unexpected_count) +
      ' unexpected of ' +
      (m.element_count - (m.missing_count ?? 0)) +
      ' evaluated'
    );
  if (m.unexpected_count != null || m.missing_count != null)
    return [
      m.unexpected_count == null ? '' : m.unexpected_count + ' unexpected',
      m.missing_count == null ? '' : m.missing_count + ' missing',
    ]
      .filter(Boolean)
      .join(', ');
  if ('observed_value' in m)
    return 'Observed ' + toJson(m.observed_value).replace(/\s*\n\s*/g, ' ');
  return '';
}
function title(r: ValidationResult) {
  const s = r.statistics;
  return (
    r.meta.expectation_suite_name +
    ' · ' +
    s.successful_expectations +
    '/' +
    s.evaluated_expectations +
    ' passed · ' +
    r.meta.row_count +
    ' rows'
  );
}
export function renderText(r: ValidationResult) {
  return [
    title(r),
    ...r.results.map((row) =>
      [
        row.success ? 'PASS' : row.exception_info.raised_exception ? 'ERROR' : 'FAIL',
        label(row),
        summary(row),
      ]
        .filter(Boolean)
        .join('  '),
    ),
  ].join('\n');
}
export function renderHtml(r: ValidationResult) {
  const heading = escape(title(r));
  const items = r.results
    .map((row) => {
      const status = row.success ? 'Pass' : row.exception_info.raised_exception ? 'Error' : 'Fail';
      const severity = row.exception_info.raised_exception
        ? 'critical'
        : (row.expectation_config.severity ?? 'critical');
      const detail = escape(toJson({ expectation: row.expectation_config, result: row.result }));
      return `<details class="${row.success ? 'pass' : 'fail'}"><summary><strong>${status}</strong> ${escape(label(row))} <small>${escape(severity)}</small><span>${escape(summary(row))}</span></summary><pre>${detail}</pre></details>`;
    })
    .join('\n');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${heading}</title>
<style>body{font:16px/1.55 system-ui;color:#1c3240;background:#f5f8fa;margin:6vh auto;padding:0 5%;max-width:960px;overflow-wrap:anywhere}h1{font-size:clamp(1.35rem,3vw,2rem)}details{margin:10px 0;padding:16px;background:white;border:1px solid #d5dee4;border-radius:9px}summary{cursor:pointer}strong{color:#006d55;display:inline-block;min-width:52px}.fail strong{color:#ad2929}small,span{color:#486171}small{padding:0 8px}span{display:block;margin-left:72px}pre{background:#edf3f7;padding:16px;overflow:auto;font-size:14px}</style></head><body><main><h1>${heading}</h1>${items}</main></body></html>`;
}
