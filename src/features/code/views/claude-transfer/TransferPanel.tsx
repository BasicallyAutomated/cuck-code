/**
 * The project's Claude Code panel: its newest transfer's "From Claude Code" summary, the workflows as Claude Code
 * left them (finished, was running there and not here, never started), and "Continue from Claude Code", which starts
 * the takeover session and opens it in the agent with the draft in the composer. Nothing is sent by pressing it.
 */
import { useMutation, useQuery } from '@tanstack/react-query';
import { Badge, Button, Callout, ScrollArea, SettingsSection, Stack, StateView, Text, useToast } from '@cuckcode/ui';
import type { ClaudeHandoff, ClaudeTransfer } from '../../../../api/contract/index.ts';
import { useServices } from '../../../../app/services.ts';
import { toApiErrorBody, toAsyncState } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import { useWorkspace } from '../../state/workspace.ts';
import { claudeHandoffsQuery, claudeTransfersQuery } from './transfer-queries.ts';
import { TransferSummary } from './TransferSummary.tsx';

function Agents({ title, labels }: { readonly title: string; readonly labels: readonly string[] }) {
  const t = useCopy();
  return (
    <Stack gap="1">
      <Text size="sm" weight="semibold">
        {title}
      </Text>
      {labels.length === 0 ? (
        <Text size="sm" tone="muted">
          {t('code.claudeTransfer.panel.none')}
        </Text>
      ) : (
        labels.map((label) => (
          <Text key={label} size="sm" mono>
            {label}
          </Text>
        ))
      )}
    </Stack>
  );
}

function Handoff({ handoff }: { readonly handoff: ClaudeHandoff }) {
  const t = useCopy();
  return (
    <Stack gap="2">
      <Stack gap="1">
        <Text weight="semibold">{handoff.name ?? handoff.runId}</Text>
        <div>
          <Badge tone={handoff.state === 'was_running' ? 'warning' : 'neutral'}>
            {t(`code.claudeTransfer.panel.runState.${handoff.state}`)}
          </Badge>
        </div>
      </Stack>
      <Agents title={t('code.claudeTransfer.panel.finished')} labels={handoff.finished.map((agent) => agent.label)} />
      <Agents
        title={t('code.claudeTransfer.panel.wasRunning')}
        labels={handoff.wasRunning.map((agent) => agent.label)}
      />
      <Agents
        title={t('code.claudeTransfer.panel.neverStarted')}
        labels={handoff.neverStarted.map((agent) => agent.label)}
      />
    </Stack>
  );
}

function Handoffs({ transfer }: { readonly transfer: ClaudeTransfer }) {
  const t = useCopy();
  const { api } = useServices();
  const query = useQuery(claudeHandoffsQuery(api, transfer.projectId, transfer.id));
  return (
    <StateView
      label={t('code.claudeTransfer.panel.handoffs')}
      state={toAsyncState({ status: query.status, data: query.data, error: query.error }, () => void query.refetch())}
      isEmpty={(data) => data.handoffs.length === 0}
      empty={{ title: t('code.claudeTransfer.panel.noHandoffs') }}
      errorTitle={t('code.claudeTransfer.panel.errorTitle')}
    >
      {(data) => (
        <Stack gap="4">
          {data.handoffs.map((handoff) => (
            <Handoff key={handoff.id} handoff={handoff} />
          ))}
        </Stack>
      )}
    </StateView>
  );
}

function Continue({ transfer }: { readonly transfer: ClaudeTransfer }) {
  const t = useCopy();
  const toast = useToast();
  const { api } = useServices();
  const { agent } = useWorkspace();
  const start = useMutation({
    mutationFn: () => api.continueFromClaude(transfer.projectId, transfer.id),
    onSuccess: async (result) => {
      await agent.open(result.sessionId, t('code.claudeTransfer.draft'));
      toast.show({ title: t('code.claudeTransfer.panel.continued'), tone: 'success' });
    },
  });
  const failure = start.error === null ? null : toApiErrorBody(start.error);
  return (
    <Stack gap="2">
      <Text size="sm" tone="muted">
        {t('code.claudeTransfer.panel.continueDescription')}
      </Text>
      <div>
        <Button
          variant="primary"
          icon="play"
          disabled={start.isPending}
          onClick={() => {
            start.mutate();
          }}
        >
          {t('code.claudeTransfer.panel.continue')}
        </Button>
      </div>
      {failure === null ? null : (
        <Callout tone="danger" icon="warning" title={t('code.claudeTransfer.panel.continueFailed')}>
          <Text size="sm">{failure.message}</Text>
        </Callout>
      )}
    </Stack>
  );
}

export function TransferPanel() {
  const t = useCopy();
  const { api } = useServices();
  const { project } = useWorkspace();
  const query = useQuery(claudeTransfersQuery(api, project.id));
  return (
    <ScrollArea label={t('code.claudeTransfer.panel.label')}>
      <StateView
        label={t('code.claudeTransfer.panel.label')}
        state={toAsyncState({ status: query.status, data: query.data, error: query.error }, () => void query.refetch())}
        isEmpty={(data) => data.transfers.length === 0}
        empty={{
          title: t('code.claudeTransfer.panel.empty.title'),
          description: t('code.claudeTransfer.panel.empty.description'),
        }}
        errorTitle={t('code.claudeTransfer.panel.errorTitle')}
      >
        {(data) => {
          const newest = data.transfers[0];
          if (newest === undefined) return null;
          return (
            <Stack gap="4">
              <SettingsSection id="claude-transfer-summary" title={t('code.claudeTransfer.summary.title')}>
                <TransferSummary transfer={newest} />
              </SettingsSection>
              <SettingsSection id="claude-transfer-continue" title={t('code.claudeTransfer.panel.continue')}>
                <Continue transfer={newest} />
              </SettingsSection>
              <SettingsSection id="claude-transfer-handoffs" title={t('code.claudeTransfer.panel.handoffs')}>
                <Handoffs transfer={newest} />
              </SettingsSection>
            </Stack>
          );
        }}
      </StateView>
    </ScrollArea>
  );
}
