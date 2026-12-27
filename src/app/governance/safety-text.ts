/** Admin › Governance › Safety: the lists and the words the panel and its policy dialog share (A4b.8). */
import type { AdvisorySeverity, LicenceClass, SafetyFinding, ScanAction } from '../../api/contract/index.ts';
import type { useCopy } from '../../copy/index.ts';

export type T = ReturnType<typeof useCopy>;

export const SEVERITIES = ['low', 'moderate', 'high', 'critical'] as const satisfies readonly AdvisorySeverity[];
export const CLASSES = [
  'permissive',
  'weak-copyleft',
  'strong-copyleft',
  'network-copyleft',
  'unknown',
] as const satisfies readonly LicenceClass[];
export const ACTIONS = ['block', 'warn', 'off'] as const satisfies readonly ScanAction[];
export const NONE = 'none';

export const severityText = (t: T, severity: AdvisorySeverity | null) =>
  severity === null
    ? t('governance.safety.noSeverity')
    : t('governance.safety.severityAtLeast', { severity: t(`governance.safety.severity.${severity}`) });

export function findingText(t: T, finding: SafetyFinding): string {
  switch (finding.kind) {
    case 'secret':
      return t('governance.safety.finding.secret', {
        file: finding.file,
        line: String(finding.line),
        rule: finding.rule,
      });
    case 'advisory':
      return t('governance.safety.finding.advisory', {
        name: finding.packageName,
        version: finding.version,
        id: finding.advisoryId,
        severity: t(`governance.safety.severity.${finding.severity}`),
        summary: finding.summary,
      });
    case 'licence':
      return t('governance.safety.finding.licence', {
        name: finding.packageName,
        licence: finding.licence ?? t('governance.safety.finding.noLicence'),
        class: t(`governance.safety.licence.${finding.licenceClass}`),
      });
  }
}
