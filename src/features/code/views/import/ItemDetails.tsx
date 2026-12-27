/**
 * What an imported project's card shows after the copy (A2d.4, A2d.6): the secrets the scan moved into the project's
 * secrets (names and places, never a value) and how each analysis subagent went, with its spend against its share —
 * or, when no AI read it, why (A2d.3).
 */
import { DescriptionList, Stack, Text, type DescriptionItem } from '@cuckcode/ui';
import type {
  CodeImportAnalysis,
  CodeImportAnalysisOffCause,
  CodeImportSecretFinding,
} from '../../../../api/contract/index.ts';
import { formatCount } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';

const OFF_TEXT = {
  blocked: 'code.imports.job.analysis.offBlocked',
  'no-model': 'code.imports.job.analysis.off',
  'no-organisation': 'code.imports.job.analysis.offNoOrganisation',
  'not-asked': 'code.imports.job.analysis.offNotAsked',
} as const satisfies Readonly<Record<CodeImportAnalysisOffCause, string>>;

const usd = new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD', minimumFractionDigits: 2 });
const formatUsd = (value: number): string => usd.format(value);

export function SecretFindings({ findings }: { readonly findings: readonly CodeImportSecretFinding[] }) {
  const t = useCopy();
  if (findings.length === 0) {
    return (
      <Text size="sm" tone="muted">
        {t('code.imports.job.secrets.none')}
      </Text>
    );
  }
  const items: DescriptionItem[] = findings.map((finding) => ({
    id: `${finding.name}:${finding.foundAt}`,
    term: (
      <Text size="sm" mono>
        {t('code.imports.job.secrets.item', { name: finding.name, foundAt: finding.foundAt })}
      </Text>
    ),
    details: (
      <Stack gap="1">
        <Text size="sm">{t(`code.imports.job.secrets.status.${finding.status}`)}</Text>
        <Text size="sm" tone="muted">
          {t(`code.imports.job.secrets.action.${finding.action}`, { name: finding.name })}
        </Text>
      </Stack>
    ),
  }));
  return (
    <DescriptionList
      label={t('code.imports.job.secrets.title', { count: formatCount(findings.length) })}
      layout="stacked"
      items={items}
    />
  );
}

export function AnalysisRuns({ analysis }: { readonly analysis: CodeImportAnalysis }) {
  const t = useCopy();
  if (analysis.status === 'off') {
    // Why no AI read it (A2d.3): every allowed vendor blocked (the blocks' own words follow), no organisation, no model.
    const cause = analysis.off?.cause ?? 'no-model';
    return (
      <Stack gap="1">
        <Text size="sm" tone="muted">
          {t(OFF_TEXT[cause])}
        </Text>
        {analysis.off?.detail === null || analysis.off?.detail === undefined ? null : (
          <Text size="sm" tone="muted">
            {analysis.off.detail}
          </Text>
        )}
      </Stack>
    );
  }
  const items: DescriptionItem[] = analysis.runs.map((run) => ({
    id: run.role,
    term: t(`code.imports.job.analysis.role.${run.role}`),
    details: (
      <Stack gap="1">
        <Text size="sm">
          {t('code.imports.job.analysis.runText', {
            status: t(`code.imports.job.analysis.run.${run.status}`),
            cost: formatUsd(run.costUsd),
            budget: formatUsd(run.budgetUsd),
            steps: formatCount(run.steps),
          })}
        </Text>
        {run.note === null ? null : (
          <Text size="sm" tone="muted">
            {run.note}
          </Text>
        )}
      </Stack>
    ),
  }));
  return (
    <Stack gap="2">
      <Text size="sm">
        {t('code.imports.job.analysis.spent', {
          cost: formatUsd(analysis.costUsd),
          budget: formatUsd(analysis.budgetUsd),
        })}
      </Text>
      <DescriptionList label={t('code.imports.job.analysis.title')} layout="stacked" items={items} />
    </Stack>
  );
}
