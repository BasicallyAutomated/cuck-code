/**
 * The topology view (A4.4; DESIGN.md § Machines view): a project's multi-machine runs, one at a time. Its roles stand
 * in their START GROUPS, left to right (each group starts once the one before it is ready); each role's card says
 * where it runs, its state and address, and which roles it was handed (or cannot reach, and why). The run's network
 * mode (A4.2) is named in its header with what it means. Below: the run's events
 * and its artifacts. While a run is going the list is read again every 2 s (./use-runs.ts), so states, addresses and
 * output arrive live; Stop tears the run down like any end. Registered by ./panel.ts as its own chunk.
 */
import { useState } from 'react';
import type { Run, RunState } from '../../../../api/contract/index.ts';
import { toApiErrorBody, toAsyncState } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import {
  Badge,
  Button,
  Grid,
  Heading,
  Inline,
  ScrollArea,
  Select,
  Skeleton,
  Stack,
  StateView,
  Text,
  Timeline,
  useToast,
  type Tone,
} from '@cuckcode/ui';
import { useWorkspace } from '../../state/workspace.ts';
import { MatrixView } from './MatrixView.tsx';
import { RoleCard } from './RoleCard.tsx';
import { isLive, useRuns, useStopRun } from './use-runs.ts';

const RUN_TONE: Readonly<Record<RunState, Tone>> = {
  starting: 'neutral',
  running: 'accent',
  collecting: 'warning',
  passed: 'success',
  failed: 'danger',
  timed_out: 'danger',
  stopped: 'neutral',
};

function RunTopology({ run, projectId }: { readonly run: Run; readonly projectId: string }) {
  const t = useCopy();
  const toast = useToast();
  const stop = useStopRun(projectId);
  const orders = [...new Set(run.roles.map((role) => role.order))].sort((a, b) => a - b);
  const network = run.network ?? 'lan';
  return (
    <Stack gap="4">
      <Inline gap="2" align="center" wrap>
        <Heading level={3} size="md">
          {run.name}
        </Heading>
        <Badge tone={RUN_TONE[run.state]}>{t(`code.runs.state.${run.state}`)}</Badge>
        {isLive(run) ? (
          <Text size="sm" tone="muted">
            {t('code.runs.live')}
          </Text>
        ) : null}
        <Badge tone="neutral">{t('code.runs.network', { mode: t(`code.runs.networkMode.${network}`) })}</Badge>
        <Text size="sm" tone="muted">
          {t('code.runs.timeout', { seconds: run.timeoutSeconds })}
        </Text>
        {isLive(run) ? (
          <Button
            variant="secondary"
            size="sm"
            icon="stop"
            loading={stop.isPending}
            onClick={() => {
              stop.mutate(run.id, {
                onSuccess: () => {
                  toast.show({ title: t('code.runs.stopped', { name: run.name }), tone: 'success' });
                },
                onError: (error) => {
                  toast.show({
                    title: t('code.runs.stopFailed'),
                    description: t(`errors.code.${toApiErrorBody(error).code}`),
                    tone: 'danger',
                  });
                },
              });
            }}
          >
            {t('code.runs.stop')}
          </Button>
        ) : null}
      </Inline>
      <Text size="sm" tone="muted">
        {t(`code.runs.networkHelp.${network}`)}
      </Text>
      <Grid minColumn="sm" gap="3">
        {orders.map((order) => (
          <Stack key={order} gap="2" as="section" aria-label={t('code.runs.group', { order })}>
            <Text size="sm" weight="semibold" tone="muted">
              {t('code.runs.group', { order })}
            </Text>
            <Stack gap="2" as="ul">
              {run.roles
                .filter((role) => role.order === order)
                .map((role) => (
                  <RoleCard key={role.name} run={run} role={role} />
                ))}
            </Stack>
          </Stack>
        ))}
      </Grid>
      <Stack gap="2" as="section" aria-label={t('code.runs.artifacts')}>
        <Heading level={4} size="sm">
          {t('code.runs.artifacts')}
        </Heading>
        {run.artifacts.length === 0 ? (
          <Text size="sm" tone="muted">
            {t('code.runs.noArtifacts')}
          </Text>
        ) : (
          <Stack gap="1" as="ul">
            {run.artifacts.map((artifact) => (
              <Stack key={artifact.id} gap="0" as="li">
                <Text size="sm" mono>
                  {t('code.runs.artifact', { role: artifact.role, path: artifact.path })}
                </Text>
                {artifact.reason === null ? null : (
                  <Text size="sm" tone="warning">
                    {t('code.runs.artifactMissing', { reason: artifact.reason })}
                  </Text>
                )}
              </Stack>
            ))}
          </Stack>
        )}
      </Stack>
      <Stack gap="2" as="section" aria-label={t('code.runs.events')}>
        <Heading level={4} size="sm">
          {t('code.runs.events')}
        </Heading>
        <Timeline
          label={t('code.runs.events')}
          timeFormat="time"
          items={run.events.map((event, index) => ({
            id: `${String(index)}-${event.kind}`,
            title: event.role === null ? event.text : t('code.runs.event', { role: event.role, text: event.text }),
            at: event.at,
            tone:
              event.kind === 'failed' || event.kind === 'timeout'
                ? 'danger'
                : event.kind === 'unreachable'
                  ? 'warning'
                  : 'neutral',
          }))}
        />
      </Stack>
    </Stack>
  );
}

/** The Code tab's panel: the open project's runs. */
export function TopologyView() {
  const { project } = useWorkspace();
  return <RunsTopology projectId={project.id} />;
}

/** A project's runs on the topology, then its test matrices (tests render it without a workspace). */
export function RunsTopology({ projectId }: { readonly projectId: string }) {
  const t = useCopy();
  const runs = useRuns(projectId);
  const [chosen, setChosen] = useState<string | null>(null);
  const state = toAsyncState(runs, () => void runs.refetch());
  return (
    <ScrollArea label={t('code.runs.tab')} focusable>
      <StateView
        state={state}
        label={t('code.runs.region')}
        errorTitle={t('code.runs.errorTitle')}
        isEmpty={(data) => data.runs.length === 0}
        empty={{ icon: 'server', title: t('code.runs.empty.title'), description: t('code.runs.empty.description') }}
        loading={<Skeleton lines={4} />}
      >
        {(data) => {
          const run = data.runs.find((candidate) => candidate.id === chosen) ?? data.runs[0];
          if (run === undefined) return null;
          return (
            <Stack gap="3" padding="3">
              {data.runs.length > 1 ? (
                <Select
                  label={t('code.runs.pick')}
                  value={run.id}
                  options={data.runs.map((candidate) => ({
                    value: candidate.id,
                    label: t('code.runs.pickOption', {
                      name: candidate.name,
                      state: t(`code.runs.state.${candidate.state}`),
                    }),
                  }))}
                  onChange={setChosen}
                />
              ) : null}
              <RunTopology run={run} projectId={projectId} />
            </Stack>
          );
        }}
      </StateView>
      <Stack gap="3" padding="3">
        <MatrixView projectId={projectId} />
      </Stack>
    </ScrollArea>
  );
}
