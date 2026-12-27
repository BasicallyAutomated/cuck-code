/** Shared by the report adapters: summaries, locations, caps. */
import type { TestLocation, TestSuite, TestSummary } from '../protocol/tools.ts';

/** Turns a path a runner printed (often absolute) into a root-relative one; undefined when it is outside. */
export type Relativize = (path: string) => string | undefined;

export function capText(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

/** The first `path:line[:column]` in a stack or message that is inside the project. */
export function locationIn(text: string, relativize: Relativize): TestLocation | undefined {
  for (const match of text.matchAll(/(?:file:\/\/)?((?:[A-Za-z]:)?[^\s():'"]+\.[A-Za-z0-9]+):(\d+)(?::(\d+))?/g)) {
    const raw = match[1];
    if (raw === undefined || raw.includes('node_modules') || raw.startsWith('node:')) continue;
    const path = relativize(raw);
    if (path === undefined) continue;
    return { path, line: Number(match[2]), ...(match[3] === undefined ? {} : { column: Number(match[3]) }) };
  }
  return undefined;
}

export function summarize(suites: readonly TestSuite[], durationMs: number): TestSummary {
  const cases = suites.flatMap((suite) => suite.cases);
  return {
    total: cases.length,
    passed: cases.filter((testCase) => testCase.status === 'passed').length,
    failed: cases.filter((testCase) => testCase.status === 'failed').length,
    skipped: cases.filter((testCase) => testCase.status === 'skipped' || testCase.status === 'todo').length,
    durationMs,
  };
}
