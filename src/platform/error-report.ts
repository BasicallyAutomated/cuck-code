/**
 * THE error-report sink (capability `lifecycle.errorReporting`): both adapters' `Platform.reportError` is this, over
 * their own log. Out of the box a report becomes one content-free log line (`error-report`: where it came from, the
 * error class, fatal or not, how many breadcrumbs) — nothing leaves the device, and the message and stack stay out
 * of the log.
 *
 * To send reports to a service (Sentry, Bugsnag, your own endpoint…), replace `createErrorReportSink` with one that
 * forwards the report (it is already scrubbed of personal data, src/app/lifecycle/errors/scrub.ts) and keep the log
 * line: docs/recipes/wire-crash-reporting.md. A network sink must go through the API worker or an allowlisted origin
 * (CSP connect-src, config/app.config.ts API_ORIGINS) and never block or throw.
 */
import type { ErrorReport, Platform } from './types.ts';

export function createErrorReportSink(log: Platform['log']): Platform['reportError'] {
  return (report: ErrorReport) => {
    log(report.fatal ? 'error' : 'warn', 'error-report', {
      source: report.source,
      name: report.name,
      fatal: report.fatal,
      breadcrumbs: report.breadcrumbs.length,
      ...(report.context.route === null ? {} : { route: report.context.route }),
    });
  };
}
