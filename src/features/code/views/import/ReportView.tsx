/**
 * The import report (A2d.7; DESIGN.md § Legacy project import, step 6): one review page with a section each — the brief,
 * the instructions, memories, the definition of done, proposed tasks, found secrets, skills and roles, hooks — each
 * accepted (entries left out or edited first), or dropped. A re-import's report (A2d.8) says what changed in the files
 * and holds only what is new or changed. Four states through StateView; sections stack on a phone.
 */
import { useQuery } from '@tanstack/react-query';
import { Badge, Callout, Heading, Stack, StateView, Text } from '@cuckcode/ui';
import type { CodeImportReport } from '../../../../api/contract/index.ts';
import { useServices } from '../../../../app/services.ts';
import { formatCount, toAsyncState } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import { reportQuery } from './import-queries.ts';
import { ReportSection } from './ReportSection.tsx';
import { TransferSummary } from '../claude-transfer/TransferSummary.tsx';

export function ReportView({ importId, itemId }: { readonly importId: string; readonly itemId: string }) {
  const t = useCopy();
  const { api } = useServices();
  const report = useQuery(reportQuery(api, importId, itemId));
  const state = toAsyncState(report, () => void report.refetch());
  return (
    <StateView
      state={state}
      label={t('code.imports.report.title')}
      errorTitle={t('code.imports.report.errorTitle')}
      isEmpty={(data) =>
        data.sections.every((section) => section.entries.length === 0) &&
        data.files === null &&
        (data.fromClaude ?? null) === null
      }
      empty={{
        icon: 'routeCode',
        title: t('code.imports.report.emptyTitle'),
        description: t('code.imports.report.emptyDescription'),
      }}
    >
      {(data) => <ReportBody report={data} />}
    </StateView>
  );
}

function FilesChanged({ files }: { readonly files: NonNullable<CodeImportReport['files']> }) {
  const t = useCopy();
  const group = (key: 'added' | 'changed' | 'missing', list: readonly string[]) =>
    list.length === 0 ? null : (
      <Stack gap="1">
        <Text size="sm" weight="medium">
          {t(`code.imports.report.files.${key}`, { count: formatCount(list.length) })}
        </Text>
        <Text size="sm" mono>
          {list.slice(0, 50).join(', ')}
        </Text>
      </Stack>
    );
  return (
    <Stack gap="2">
      <Heading level={3} size="sm">
        {t('code.imports.report.files.title')}
      </Heading>
      {group('added', files.added)}
      {group('changed', files.changed)}
      {group('missing', files.missing)}
    </Stack>
  );
}

function ReportBody({ report }: { readonly report: CodeImportReport }) {
  const t = useCopy();
  return (
    <Stack gap="4">
      <Callout tone={report.live ? 'success' : 'accent'} icon={report.live ? 'check' : 'info'}>
        <Text size="sm">{t(report.live ? 'code.imports.report.live' : 'code.imports.report.pending')}</Text>
      </Callout>
      {report.files === null ? null : <FilesChanged files={report.files} />}
      {report.fromClaude === undefined || report.fromClaude === null ? null : (
        <Stack gap="2">
          <Heading level={3} size="sm">
            {t('code.claudeTransfer.summary.title')}
          </Heading>
          <TransferSummary transfer={report.fromClaude} />
        </Stack>
      )}
      <Stack as="ul" gap="3">
        {report.sections
          .filter((section) => section.entries.length > 0 || section.unchanged > 0)
          .map((section) => (
            <ReportSection key={section.key} report={report} section={section} />
          ))}
      </Stack>
      {report.sections.every((section) => section.entries.length === 0) ? (
        <Badge tone="neutral">{t('code.imports.report.emptyTitle')}</Badge>
      ) : null}
    </Stack>
  );
}
