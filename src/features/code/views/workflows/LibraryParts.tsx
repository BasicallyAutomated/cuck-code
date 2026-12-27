/**
 * The library's parts of one workflow (A4g.11, A4g.12, A4g.5, A4g.7): where it was forked from and the difference
 * from its parent, the description flags of its latest version, its checking kit, and what its last run adds (where
 * each job ran, what it started, what started it, its harness, the supervisor's flag). Text only: a script line is
 * shown, never run.
 */
import { useQuery } from '@tanstack/react-query';
import type { CodeWorkflow, CodeWorkflowRun } from '../../../../api/contract/index.ts';
import { useServices } from '../../../../app/services.ts';
import { useCopy } from '../../../../copy/index.ts';
import { Badge, Callout, CodeBlock, Disclosure, ListRow, RowList, SettingsSection, Stack, Text } from '@cuckcode/ui';
import { diffKey } from './keys.ts';

const DIFF_MARK = { same: ' ', add: '+', del: '-' } as const;

function Diff({ workflow }: { readonly workflow: CodeWorkflow }) {
  const t = useCopy();
  const { api } = useServices();
  const diff = useQuery({
    queryKey: diffKey(workflow.projectId, workflow.id, workflow.latestVersion),
    queryFn: ({ signal }) => api.getCodeWorkflowDiff(workflow.projectId, workflow.id, 'parent', { signal }),
  });
  if (diff.isError) return <Text tone="muted">{t('code.workflows.diffError')}</Text>;
  if (diff.data === undefined) return <Text tone="muted">{t('code.workflows.diffLoading')}</Text>;
  const text = diff.data.lines.map((line) => `${DIFF_MARK[line.op]} ${line.text}`).join('\n');
  return (
    <Stack gap="2">
      <Text tone="muted">
        {t('code.workflows.diffSummary', { added: diff.data.added, removed: diff.data.removed })}
      </Text>
      <CodeBlock language="diff" code={text} collapsedLines={40}>
        {text}
      </CodeBlock>
    </Stack>
  );
}

/** Where the workflow came from, and the difference from it (only for a fork). */
export function ForkedFrom({ workflow }: { readonly workflow: CodeWorkflow }) {
  const t = useCopy();
  const parent = workflow.forkedFrom ?? null;
  if (parent === null) return null;
  return (
    <Stack gap="2">
      <Text tone="muted">{t('code.workflows.forkedFrom', { name: parent.name, version: parent.version })}</Text>
      <Disclosure showLabel={t('code.workflows.showDiff')} hideLabel={t('code.workflows.hideDiff')} lazy>
        <Diff workflow={workflow} />
      </Disclosure>
    </Stack>
  );
}

/** The latest version's description checked against its script: what does not match. */
export function VersionFlags({ workflow }: { readonly workflow: CodeWorkflow }) {
  const t = useCopy();
  const latest = workflow.versions[0];
  const flags = (latest?.flags ?? []).filter((flag) => flag.code !== 'dynamic-steps');
  return (
    <Stack gap="2">
      {latest?.placement === null || latest?.placement === undefined ? null : (
        <Text tone="muted">{t('code.workflows.placementName', { name: latest.placement })}</Text>
      )}
      {flags.length === 0 ? null : (
        <Callout tone="warning" title={t('code.workflows.flagsTitle')}>
          <RowList label={t('code.workflows.flagsTitle')}>
            {flags.map((flag) => (
              <ListRow
                key={`${flag.code}:${flag.id ?? ''}`}
                title={t(`code.workflows.flagCode.${flag.code}`)}
                description={flag.detail}
              />
            ))}
          </RowList>
        </Callout>
      )}
    </Stack>
  );
}

/** The workflow's checking kit (A4g.5): proven or refused, and what its mutation testing caught. */
export function KitSection({ workflow }: { readonly workflow: CodeWorkflow }) {
  const t = useCopy();
  const kit = workflow.kit ?? null;
  return (
    <SettingsSection id="code-workflow-kit" title={t('code.workflows.kitTitle')}>
      {kit === null ? (
        <Text tone="muted">{t('code.workflows.kitNone')}</Text>
      ) : (
        <ListRow
          title={t('code.workflows.version', { version: kit.version })}
          description={kit.reason ?? kit.note}
          badges={
            <Badge tone={kit.status === 'proven' ? 'success' : 'warning'}>
              {t(`code.workflows.kitStatus.${kit.status}`)}
            </Badge>
          }
          meta={[
            { id: 'caught', label: t('code.workflows.kitCaught', { caught: kit.caught, planted: kit.planted }) },
            { id: 'at', label: t('code.workflows.savedAt'), time: kit.createdAt },
          ]}
        />
      )}
    </SettingsSection>
  );
}

/** What a run adds beside its steps: where each job ran, what it started and what started it. */
export function RunExtras({ run }: { readonly run: CodeWorkflowRun }) {
  const t = useCopy();
  const placements = run.placements ?? [];
  const started = run.started ?? [];
  return (
    <Stack gap="2">
      {run.supervisor === null || run.supervisor === undefined ? null : (
        <Callout tone="warning" title={t('code.workflows.stuck')}>
          {t('code.workflows.supervisorFlagged')}
        </Callout>
      )}
      {run.trigger === null || run.trigger === undefined ? null : (
        <Text tone="muted">
          {t('code.workflows.triggeredBy', { output: run.trigger.output, workflow: run.trigger.workflowName })}
        </Text>
      )}
      {run.harness === null || run.harness === undefined ? null : (
        <Text tone="muted">
          {t('code.workflows.harnessUsed', { name: run.harness.name, version: run.harness.version })}
        </Text>
      )}
      {run.kit === null || run.kit === undefined ? null : (
        <Text tone="muted">{t('code.workflows.kitUsed', { version: run.kit.version })}</Text>
      )}
      {started.length === 0 ? null : (
        <RowList label={t('code.workflows.startedTitle')}>
          {started.map((item) => (
            <ListRow
              key={item.runId}
              title={item.workflowName}
              titleMono
              description={t('code.workflows.startedOn', { output: item.output })}
            />
          ))}
        </RowList>
      )}
      {placements.length === 0 ? null : (
        <Disclosure
          showLabel={t('code.workflows.placementsTitle')}
          hideLabel={t('code.workflows.placementsTitle')}
          lazy
        >
          <RowList label={t('code.workflows.placementsTitle')}>
            {placements.map((placement, index) => (
              <ListRow
                key={`${placement.key}:${String(index)}`}
                title={placement.key}
                titleMono
                description={t(`code.workflows.placementJob.${placement.kind}`)}
                meta={[{ id: 'machine', label: t('code.workflows.data', { value: placement.machine }) }]}
              />
            ))}
          </RowList>
        </Disclosure>
      )}
    </Stack>
  );
}
