/**
 * One import job, live (A2d.1): each project with its phase, a progress bar while it copies, why a refused one was
 * refused (with "Import anyway for this project" when licences alone refused it: ./ImportAnyway.tsx), and — once it
 * has landed — its inventory and a way into it. Polled while the job runs. Four states
 * through StateView (loading, error with a retry, a job with no projects, the job); cards stack on a phone.
 */
import { useQuery } from '@tanstack/react-query';
import { useId } from 'react';
import {
  Badge,
  Button,
  Callout,
  Card,
  Disclosure,
  Heading,
  Inline,
  ProgressBar,
  Stack,
  StateView,
  Text,
} from '@cuckcode/ui';
import type {
  CodeImportItem,
  CodeImportJob,
  CodeImportPhase,
  CodeImportStatus,
} from '../../../../api/contract/index.ts';
import { useServices } from '../../../../app/services.ts';
import { formatCount, formatList, toAsyncState } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import { blockName } from './blocks.ts';
import { importQuery } from './import-queries.ts';
import { useImportProgress } from './import-progress.ts';
import { HarnessResult } from './HarnessResult.tsx';
import { ImportAnyway } from './ImportAnyway.tsx';
import { InventoryView } from './InventoryView.tsx';
import { AnalysisRuns, SecretFindings } from './ItemDetails.tsx';
import { Reimport } from './Reimport.tsx';
import { ReportView } from './ReportView.tsx';

type Tone = 'neutral' | 'accent' | 'danger' | 'success' | 'warning';

const STATUS_TONE: Readonly<Record<CodeImportStatus, Tone>> = {
  queued: 'neutral',
  running: 'accent',
  done: 'success',
  partial: 'warning',
  failed: 'danger',
};

const HISTORY_TEXT = {
  kept: 'code.imports.job.historyKept',
  imported: 'code.imports.job.historyImported',
  pending: 'code.imports.job.historyPending',
} as const;

const PHASE_TONE: Readonly<Record<CodeImportPhase, Tone>> = {
  queued: 'neutral',
  fetching: 'accent',
  staging: 'accent',
  secrets: 'accent',
  history: 'accent',
  inventory: 'accent',
  analysis: 'accent',
  done: 'success',
  failed: 'danger',
};

interface JobActions {
  readonly onOpenProject: (projectId: string) => void;
  /** A session to open in a project ("Continue in OpenCode" after an import from another coding app). */
  readonly onOpenSession?: (projectId: string, sessionId: string) => void;
  /** A re-import started (A2d.8): its job replaces this one. */
  readonly onStarted: (job: CodeImportJob) => void;
}

export function ImportJobView({ importId, ...actions }: { readonly importId: string } & JobActions) {
  const t = useCopy();
  const { api } = useServices();
  const job = useQuery(importQuery(api, importId));
  useImportProgress(api, importId);
  const state = toAsyncState(job, () => void job.refetch());
  return (
    <StateView
      state={state}
      label={t('code.imports.regionLabel')}
      errorTitle={t('code.imports.job.errorTitle')}
      isEmpty={(data) => data.items.length === 0}
      empty={{
        icon: 'routeCode',
        title: t('code.imports.job.emptyTitle'),
        description: t('code.imports.job.emptyDescription'),
      }}
    >
      {(data) => <JobBody job={data} {...actions} />}
    </StateView>
  );
}

function JobBody({ job, ...actions }: { readonly job: CodeImportJob } & JobActions) {
  const t = useCopy();
  return (
    <Stack gap="4">
      <Inline gap="2" align="center">
        <Badge tone={STATUS_TONE[job.status]}>{t(`code.imports.job.status.${job.status}`)}</Badge>
      </Inline>
      <Stack as="ul" gap="3">
        {job.items.map((item) => (
          <ItemCard key={item.id} importId={job.id} item={item} {...actions} />
        ))}
      </Stack>
    </Stack>
  );
}

function ItemCard({
  importId,
  item,
  onOpenProject,
  onOpenSession,
  onStarted,
}: { readonly importId: string; readonly item: CodeImportItem } & JobActions) {
  const t = useCopy();
  const headingId = useId();
  const copying = item.phase === 'fetching' || item.phase === 'staging';
  const projectId = item.projectId;
  return (
    <Card as="li" aria-labelledby={headingId}>
      <Stack gap="3">
        <Inline gap="2" align="center" wrap>
          <Heading level={2} size="md" id={headingId}>
            {item.name}
          </Heading>
          <Badge tone={PHASE_TONE[item.phase]}>{t(`code.imports.job.phase.${item.phase}`)}</Badge>
        </Inline>
        <Text size="sm" tone="muted" truncate>
          {item.sourceLabel}
        </Text>
        {item.blocks === undefined || item.blocks.length === 0 ? null : (
          <Text size="sm" tone="muted">
            {t('code.imports.blocks.chosen', {
              list: formatList(item.blocks.map((block) => blockName(t, block))),
            })}
          </Text>
        )}
        {copying || item.phase === 'inventory' ? (
          <ProgressBar
            label={t('code.imports.job.progress')}
            value={item.filesTotal === null ? null : item.filesDone}
            max={Math.max(item.filesTotal ?? 1, 1)}
            {...(item.filesTotal === null
              ? {}
              : {
                  valueText: t('code.imports.job.progressText', {
                    done: formatCount(item.filesDone),
                    total: formatCount(item.filesTotal),
                  }),
                })}
          />
        ) : null}
        {item.error === null ? null : (
          <Callout tone="danger" icon="warning" title={t(`code.imports.job.error.${item.error.code}`)}>
            <Text size="sm">{item.error.message}</Text>
          </Callout>
        )}
        {item.phase === 'failed' && item.error?.licences !== undefined && projectId !== null ? (
          <ImportAnyway importId={importId} item={item} licences={item.error.licences} />
        ) : null}
        {item.phase === 'done' ? (
          <Stack gap="2">
            {item.ignored > 0 ? (
              <Text size="sm" tone="muted">
                {t('code.imports.job.ignored', { count: formatCount(item.ignored) })}
              </Text>
            ) : null}
            {item.history === null ? null : (
              <Text size="sm" tone="muted">
                {t(HISTORY_TEXT[item.history])}
                {item.historyNote === null ? null : ` ${item.historyNote}`}
              </Text>
            )}
          </Stack>
        ) : null}
        {item.harness === undefined || item.phase === 'failed' ? null : (
          <HarnessResult
            result={item.harness}
            projectId={projectId}
            {...(onOpenSession === undefined ? {} : { onOpenSession })}
          />
        )}
        {item.secrets === null || item.secrets.length === 0 ? null : (
          <Callout
            tone="warning"
            icon="warning"
            title={t('code.imports.job.secrets.title', { count: formatCount(item.secrets.length) })}
          >
            <SecretFindings findings={item.secrets} />
          </Callout>
        )}
        {item.inventory === null ? null : (
          <Disclosure showLabel={t('code.imports.inventory.title')} hideLabel={t('code.imports.inventory.title')}>
            <InventoryView name={item.name} inventory={item.inventory} />
          </Disclosure>
        )}
        {item.analysis === null ? null : (
          <Disclosure showLabel={t('code.imports.job.analysis.title')} hideLabel={t('code.imports.job.analysis.title')}>
            <AnalysisRuns analysis={item.analysis} />
          </Disclosure>
        )}
        {item.phase === 'done' && projectId !== null ? (
          <Disclosure lazy showLabel={t('code.imports.report.title')} hideLabel={t('code.imports.report.title')}>
            <ReportView importId={importId} itemId={item.id} />
          </Disclosure>
        ) : null}
        {item.phase === 'done' && projectId !== null ? (
          <Disclosure
            lazy
            showLabel={t('code.imports.job.reimport.open')}
            hideLabel={t('code.imports.job.reimport.open')}
          >
            <Reimport importId={importId} item={item} onStarted={onStarted} />
          </Disclosure>
        ) : null}
        {item.phase === 'done' && projectId !== null ? (
          <Inline gap="2">
            <Button
              variant="secondary"
              onClick={() => {
                onOpenProject(projectId);
              }}
            >
              {t('code.imports.job.openProject', { name: item.name })}
            </Button>
          </Inline>
        ) : null}
      </Stack>
    </Card>
  );
}
