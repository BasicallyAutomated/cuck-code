/** The conformance report as text (a terminal) — the JSON form is the report object itself (`--json`). */
import { GROUPS, type CheckResult } from './kit.ts';
import type { ConformanceReport } from './run.ts';

const MARK = { pass: '✓', fail: '✗', skip: '–' } as const;

function line(result: CheckResult): string[] {
  const out = [`  ${MARK[result.status]} ${result.name}${result.detail === undefined ? '' : ` — ${result.detail}`}`];
  if (result.status === 'fail' && result.hint !== undefined) out.push(`      fix: ${result.hint}`);
  return out;
}

export function formatReport(report: ConformanceReport, options: { readonly verbose?: boolean } = {}): string {
  const out = [`Backend conformance: ${report.baseUrl}${report.writes ? ' (with writes)' : ' (read-only)'}`, ''];
  for (const group of ['connect', ...GROUPS.filter((name) => name !== 'connect')] as const) {
    const results = report.results.filter((result) => result.group === group);
    if (results.length === 0) continue;
    const failed = results.filter((result) => result.status === 'fail').length;
    const passed = results.filter((result) => result.status === 'pass').length;
    out.push(`${group} — ${String(passed)} passed${failed > 0 ? `, ${String(failed)} FAILED` : ''}`);
    for (const result of results) {
      // Passes are summarised unless verbose; failures and skips always show (a skip says what was not proven).
      if (result.status === 'pass' && options.verbose !== true) continue;
      out.push(...line(result));
    }
  }
  const { pass, fail, skip } = report.summary;
  out.push(
    '',
    `Coverage: ${String(report.coverage.exercised)} of ${String(report.coverage.endpoints)} contract endpoints exercised` +
      (report.writes ? '' : ' (add --writes against a test server for streams, uploads and creates)'),
    `${report.ok ? 'PASS' : 'FAIL'}: ${String(pass)} passed, ${String(fail)} failed, ${String(skip)} skipped in ${(report.durationMs / 1000).toFixed(1)} s`,
  );
  return out.join('\n');
}
