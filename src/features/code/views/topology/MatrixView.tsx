/**
 * Test matrices (A4.5; DESIGN.md § Harness ideas 12) beside the runs: a project's matrix runs, one at a time. Each
 * cell (a browser on an operating system, at one viewport) says where it was shot, how it compares with its last
 * good version (the share of pixels that moved), why it changed, failed, is flaky or was not placed, and every try
 * it took. The diff view shows the baseline, the new shot and the diff image (moved pixels in red) one at a time;
 * Accept takes a changed, flaky or new shot as the cell's last good version. The run's retry rules are listed with it.
 */
import { useId, useState } from 'react';
import type {
  MatrixCell,
  MatrixCellState,
  MatrixImageKind,
  MatrixRun,
  MatrixRunState,
} from '../../../../api/contract/index.ts';
import { toApiErrorBody, toAsyncState } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import {
  Badge,
  Button,
  Card,
  Disclosure,
  Figure,
  Heading,
  Inline,
  SegmentedControl,
  Select,
  Skeleton,
  Stack,
  StateView,
  Text,
  useToast,
  type Tone,
} from '@cuckcode/ui';
import { isMatrixLive, useAcceptCell, useMatrices, useMatrixImage } from './use-matrices.ts';

const RUN_TONE: Readonly<Record<MatrixRunState, Tone>> = {
  running: 'accent',
  passed: 'success',
  changed: 'warning',
  failed: 'danger',
};

const CELL_TONE: Readonly<Record<MatrixCellState, Tone>> = {
  waiting: 'neutral',
  shooting: 'accent',
  passed: 'success',
  new: 'neutral',
  changed: 'warning',
  flaky: 'warning',
  failed: 'danger',
  unplaced: 'danger',
  accepted: 'success',
};

const ACCEPTABLE = new Set<MatrixCellState>(['changed', 'flaky', 'new']);

function DiffView({ run, cell }: { readonly run: MatrixRun; readonly cell: MatrixCell }) {
  const t = useCopy();
  const kinds = (['baseline', 'current', 'diff'] as const).filter((kind) => cell.images[kind]);
  const [kind, setKind] = useState<MatrixImageKind>(kinds.includes('diff') ? 'diff' : (kinds[0] ?? 'current'));
  const image = useMatrixImage(run.id, cell.id, kind, cell.images[kind]);
  if (kinds.length === 0) return null;
  return (
    <Stack gap="2">
      <SegmentedControl
        label={t('code.matrices.image.label', { cell: cell.id })}
        value={kind}
        options={kinds.map((value) => ({ value, label: t(`code.matrices.image.${value}`) }))}
        onChange={setKind}
      />
      {image.failed ? (
        <Text size="sm" tone="warning">
          {t('code.matrices.image.failed')}
        </Text>
      ) : (
        <Figure
          src={image.url ?? null}
          alt={t('code.matrices.image.alt', { kind: t(`code.matrices.image.${kind}`), cell: cell.id })}
        />
      )}
    </Stack>
  );
}

function CellCard({
  run,
  cell,
  projectId,
}: {
  readonly run: MatrixRun;
  readonly cell: MatrixCell;
  readonly projectId: string;
}) {
  const t = useCopy();
  const toast = useToast();
  const accept = useAcceptCell(projectId);
  const headingId = useId();
  return (
    <Card as="li" variant="outline" padding="3" aria-labelledby={headingId}>
      <Stack gap="2">
        <Inline gap="2" align="center" wrap>
          <Text weight="semibold" id={headingId}>
            {t('code.matrices.target', {
              browser: t(`code.matrices.browser.${cell.browser}`),
              os: cell.os === null ? t('code.matrices.anyOs') : t(`code.matrices.os.${cell.os}`),
              viewport: cell.viewport.name,
              width: cell.viewport.width,
              height: cell.viewport.height,
            })}
          </Text>
          <Badge tone={CELL_TONE[cell.state]}>{t(`code.matrices.cellState.${cell.state}`)}</Badge>
        </Inline>
        {cell.machineName === null ? null : (
          <Text size="sm" tone="muted">
            {t('code.matrices.on', { machine: cell.machineName })}
          </Text>
        )}
        {cell.diffShare === null ? null : (
          <Text size="sm" mono>
            {t('code.matrices.moved', {
              percent: (cell.diffShare * 100).toFixed(2),
              pixels: cell.changedPixels ?? 0,
            })}
          </Text>
        )}
        {cell.reason === null ? null : (
          <Text size="sm" tone={cell.state === 'failed' || cell.state === 'unplaced' ? 'danger' : 'muted'}>
            {cell.reason}
          </Text>
        )}
        {cell.attempts.length === 0 ? null : (
          <Disclosure
            showLabel={t('code.matrices.attempts', { count: cell.attempts.length })}
            hideLabel={t('code.matrices.attempts', { count: cell.attempts.length })}
          >
            <Stack gap="1" as="ol">
              {cell.attempts.map((attempt, index) => (
                <Stack key={`${String(index)}-${attempt.at}`} as="li" gap="0">
                  <Text size="sm">
                    {t('code.matrices.attempt', {
                      outcome: t(`code.matrices.outcome.${attempt.outcome}`),
                      machine: attempt.machineName,
                      note: attempt.note,
                    })}
                  </Text>
                </Stack>
              ))}
            </Stack>
          </Disclosure>
        )}
        {cell.images.current || cell.images.baseline ? (
          <Disclosure
            showLabel={t('code.matrices.showDiff', { cell: cell.id })}
            hideLabel={t('code.matrices.hideDiff', { cell: cell.id })}
          >
            <DiffView run={run} cell={cell} />
          </Disclosure>
        ) : null}
        {ACCEPTABLE.has(cell.state) && cell.images.current ? (
          <Inline gap="2">
            <Button
              variant="secondary"
              size="sm"
              icon="check"
              loading={accept.isPending}
              onClick={() => {
                accept.mutate(
                  { matrixId: run.id, cellId: cell.id },
                  {
                    onSuccess: () => {
                      toast.show({ title: t('code.matrices.accepted', { cell: cell.id }), tone: 'success' });
                    },
                    onError: (error) => {
                      toast.show({
                        title: t('code.matrices.acceptFailed'),
                        description: t(`errors.code.${toApiErrorBody(error).code}`),
                        tone: 'danger',
                      });
                    },
                  },
                );
              }}
            >
              {t('code.matrices.accept')}
            </Button>
          </Inline>
        ) : null}
      </Stack>
    </Card>
  );
}

function MatrixRunView({ run, projectId }: { readonly run: MatrixRun; readonly projectId: string }) {
  const t = useCopy();
  return (
    <Stack gap="3">
      <Inline gap="2" align="center" wrap>
        <Heading level={4} size="sm">
          {run.name}
        </Heading>
        <Badge tone={RUN_TONE[run.state]}>{t(`code.matrices.state.${run.state}`)}</Badge>
        {isMatrixLive(run) ? (
          <Text size="sm" tone="muted">
            {t('code.runs.live')}
          </Text>
        ) : null}
        <Text size="sm" tone="muted" mono>
          {run.page.path}
        </Text>
      </Inline>
      <Text size="sm" tone="muted">
        {t('code.matrices.threshold', {
          percent: (run.thresholdShare * 100).toFixed(2),
          tolerance: run.tolerance,
          retries: run.retries,
        })}
      </Text>
      <Disclosure showLabel={t('code.matrices.rules')} hideLabel={t('code.matrices.rules')}>
        <Stack gap="1" as="ul">
          {run.retryRules.map((rule) => (
            <Stack key={rule} as="li" gap="0">
              <Text size="sm">{rule}</Text>
            </Stack>
          ))}
        </Stack>
      </Disclosure>
      <Stack gap="2" as="ul">
        {run.cells.map((cell) => (
          <CellCard key={cell.id} run={run} cell={cell} projectId={projectId} />
        ))}
      </Stack>
    </Stack>
  );
}

/** A project's test matrices (below its runs in the topology view). */
export function MatrixView({ projectId }: { readonly projectId: string }) {
  const t = useCopy();
  const matrices = useMatrices(projectId);
  const [chosen, setChosen] = useState<string | null>(null);
  const state = toAsyncState(matrices, () => void matrices.refetch());
  return (
    <Stack gap="2" as="section" aria-label={t('code.matrices.title')}>
      <Heading level={3} size="md">
        {t('code.matrices.title')}
      </Heading>
      <StateView
        state={state}
        label={t('code.matrices.region')}
        errorTitle={t('code.matrices.errorTitle')}
        isEmpty={(data) => data.matrices.length === 0}
        empty={{
          icon: 'image',
          title: t('code.matrices.empty.title'),
          description: t('code.matrices.empty.description'),
        }}
        loading={<Skeleton lines={3} />}
      >
        {(data) => {
          const run = data.matrices.find((candidate) => candidate.id === chosen) ?? data.matrices[0];
          if (run === undefined) return null;
          return (
            <Stack gap="3">
              {data.matrices.length > 1 ? (
                <Select
                  label={t('code.matrices.pick')}
                  value={run.id}
                  options={data.matrices.map((candidate) => ({
                    value: candidate.id,
                    label: t('code.runs.pickOption', {
                      name: candidate.name,
                      state: t(`code.matrices.state.${candidate.state}`),
                    }),
                  }))}
                  onChange={setChosen}
                />
              ) : null}
              <MatrixRunView run={run} projectId={projectId} />
            </Stack>
          );
        }}
      </StateView>
    </Stack>
  );
}
