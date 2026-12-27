/**
 * What "Include diagnostics" attaches to feedback (capability `help.feedback`): the app's version, the platform, the
 * language, the page's route id and the last few errors the crash hook reported (`lifecycle.errorReporting`; already
 * scrubbed, no stacks). Built once when the form opens, shown verbatim (DiagnosticsPreview) and sent exactly as shown.
 */
import { FEEDBACK } from '../../../config/help.ts';
import type { FeedbackDiagnostics } from '../../api/contract/index.ts';
import { LOCALE } from '../../copy/index.ts';
import type { Platform } from '../../platform/types.ts';
import { currentErrorReporter, type ErrorReporter } from '../lifecycle/errors/reporter.ts';

export interface DiagnosticsSources {
  readonly platform: Pick<Platform, 'kind' | 'os'>;
  readonly appVersion?: string;
  readonly locale?: string;
  /** The app's error reporter (null while error reporting is off or not started). */
  readonly reporter?: Pick<ErrorReporter, 'recentErrors' | 'currentRoute'> | null;
  /** The page's route id when the reporter does not know it. */
  readonly route?: string | null;
}

export function collectDiagnostics(sources: DiagnosticsSources): FeedbackDiagnostics {
  const reporter = sources.reporter === undefined ? currentErrorReporter() : sources.reporter;
  return {
    appVersion: sources.appVersion ?? __APP_VERSION__,
    platform: sources.platform.kind,
    os: sources.platform.os,
    locale: sources.locale ?? LOCALE,
    route: reporter?.currentRoute() ?? sources.route ?? null,
    recentErrors: (reporter?.recentErrors() ?? []).slice(0, FEEDBACK.maxErrors).map((error) => ({
      name: error.name,
      message: error.message,
      source: error.source,
      at: error.at,
    })),
  };
}

/** The payload as the preview shows it: the JSON that is sent, indented. */
export function diagnosticsPayload(diagnostics: FeedbackDiagnostics): string {
  return JSON.stringify(diagnostics, null, 2);
}
