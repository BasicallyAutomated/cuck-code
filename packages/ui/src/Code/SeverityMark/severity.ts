/** Diagnostic severities: the icon each draws and the order lists and counts use. */
import type { CodeDiagnosticSeverity, IconName } from '../../types.ts';

export const SEVERITY_ICONS: Readonly<Record<CodeDiagnosticSeverity, IconName>> = {
  error: 'error',
  warning: 'warning',
  info: 'info',
  hint: 'info',
};

/** Most severe first: the order lists and counts use. */
export const SEVERITY_ORDER: readonly CodeDiagnosticSeverity[] = ['error', 'warning', 'info', 'hint'];
