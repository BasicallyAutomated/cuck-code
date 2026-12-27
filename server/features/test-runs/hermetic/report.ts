/**
 * A hermetic run's breaches as test results (A3.29): each one becomes a FAILED check in a `hermetic` suite, named
 * after the test that did it, and a run with any breach is failed whatever its own tests said. A breach is never a
 * warning: a run that opened a browser on somebody's desktop did not pass. The output ends with what happened and
 * how strongly the run was held (a namespace, or the environment and guards only).
 */
import type { TestCase, TestRunOutput, TestSuite } from '../../../../packages/tool-host/src/protocol/tools.ts';
import {
  describeBreach,
  HERMETIC_COPY,
  type HermeticLocale,
  type HermeticReport,
} from '../../../../runner/src/hermetic/index.ts';

export function breachSuite(report: HermeticReport, locale: HermeticLocale = 'en'): TestSuite | null {
  if (report.breaches.length === 0) return null;
  const copy = HERMETIC_COPY[locale];
  const cases: TestCase[] = report.breaches.map((breach) => {
    const message = describeBreach(breach, locale);
    return {
      name: breach.test ?? copy.unnamed,
      fullName: `${copy.check} › ${message}`,
      status: 'failed',
      durationMs: 0,
      ...(breach.file === null ? {} : { file: breach.file }),
      failure: { message },
    };
  });
  // The suite's name is fixed (a reader finds the breaches by it); the cases say it in the reader's language.
  return { name: 'hermetic', cases };
}

/** The runner's output with the breaches folded in. */
export function withBreaches(
  output: TestRunOutput,
  report: HermeticReport,
  locale: HermeticLocale = 'en',
): TestRunOutput {
  const copy = HERMETIC_COPY[locale];
  const footer = [copy.isolation[report.isolation]];
  const suite = breachSuite(report, locale);
  if (suite === null) return { ...output, output: `${output.output}\n${footer.join('\n')}` };
  const lines = [copy.summary(suite.cases.length), ...suite.cases.map((item) => `  ✗ ${item.failure?.message ?? ''}`)];
  const failed = suite.cases.length;
  return {
    ...output,
    status: output.status === 'passed' ? 'failed' : output.status,
    summary: { ...output.summary, total: output.summary.total + failed, failed: output.summary.failed + failed },
    suites: [...output.suites, suite],
    output: `${output.output}\n${[...lines, ...footer].join('\n')}`,
  };
}
