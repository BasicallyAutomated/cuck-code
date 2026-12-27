/**
 * JUnit XML → test suites (the format most runners can write: vitest `--reporter=junit`, jest-junit, pytest
 * `--junitxml`, cargo2junit, go-junit-report). `<testsuite>` → a suite; `<testcase>` → a case (failed with a
 * `<failure>` or `<error>`, skipped with `<skipped>`); the location comes from `file`/`line` attributes or the first
 * `path:line:column` in the failure text.
 */
import { descendants, parseXml, type XmlElement } from '../lib/xml.ts';
import type { TestCase, TestFailure, TestSuite } from '../protocol/tools.ts';
import { capText, locationIn, type Relativize } from './common.ts';

function seconds(value: string | undefined): number {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.round(number * 1000) : 0;
}

function failureOf(testcase: XmlElement, relativize: Relativize): TestFailure | undefined {
  const node = testcase.children.find((child) => child.name === 'failure' || child.name === 'error');
  if (!node) return undefined;
  const stack = node.text.trim();
  const message = (node.attributes['message'] ?? stack.split('\n')[0] ?? '').trim() || node.name;
  const file = testcase.attributes['file'];
  const line = Number(testcase.attributes['line']);
  const location =
    file !== undefined && Number.isInteger(line) && line > 0
      ? { path: relativize(file) ?? file, line }
      : locationIn(stack, relativize);
  return {
    message: capText(message, 1_000),
    ...(stack === '' ? {} : { stack: capText(stack, 4_096) }),
    ...(location === undefined ? {} : { location }),
  };
}

export function parseJunit(xml: string, relativize: Relativize = (path) => path): TestSuite[] | null {
  const root = parseXml(xml);
  if (!root) return null;
  const suites = root.name === 'testsuite' ? [root] : descendants(root, 'testsuite');
  return suites
    .map((suite): TestSuite => {
      const file = suite.attributes['file'];
      const cases = suite.children
        .filter((child) => child.name === 'testcase')
        .map((testcase): TestCase => {
          const name = testcase.attributes['name'] ?? '';
          const className = testcase.attributes['classname'];
          const failure = failureOf(testcase, relativize);
          const skipped = testcase.children.some((child) => child.name === 'skipped');
          const caseFile = testcase.attributes['file'] ?? file;
          const parts = name.split(/\s+[>›]\s+/);
          return {
            name: parts.at(-1) ?? name,
            fullName: parts.join(' › '),
            status: failure ? 'failed' : skipped ? 'skipped' : 'passed',
            durationMs: seconds(testcase.attributes['time']),
            ...(caseFile === undefined
              ? className === undefined
                ? {}
                : { file: relativize(className) ?? className }
              : { file: relativize(caseFile) ?? caseFile }),
            ...(failure === undefined ? {} : { failure }),
          };
        });
      return {
        name: suite.attributes['name'] ?? '',
        ...(file === undefined ? {} : { file: relativize(file) ?? file }),
        cases,
      };
    })
    .filter((suite) => suite.cases.length > 0);
}
