/**
 * What an import from another coding app brought besides the files (`CodeImportItem.harness`; 2026-11-29): its chats, instruction files and config, and
 * "Continue in <app>", which opens a session over them (`continueFromClaude`: the imported chats in its opening
 * context) on that app's harness (`setCodeSessionRunsOn`), so the conversation goes on where it was. A harness that
 * cannot answer here refuses the switch with its reason, and the session stays on this app's agent.
 */
import { useMutation, useQuery } from '@tanstack/react-query';
import { Button, Callout, Inline, Stack, Text } from '@cuckcode/ui';
import type { CodeImportHarnessResult, Id } from '../../../../api/contract/index.ts';
import { useServices } from '../../../../app/services.ts';
import { formatCount, toApiErrorBody } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import { chatHarnessesQuery, runsOnRequestFor } from '../../../../app/code/harness/harnesses.ts';

export function HarnessResult({
  result,
  projectId,
  onOpenSession,
}: {
  readonly result: CodeImportHarnessResult;
  readonly projectId: Id | null;
  /** Absent: no Continue (the page cannot open a session). */
  readonly onOpenSession?: (projectId: Id, sessionId: Id) => void;
}) {
  const t = useCopy();
  const { api } = useServices();
  const harnesses = useQuery(chatHarnessesQuery(api));
  const name =
    harnesses.data?.harnesses.find((harness) => harness.id === result.source)?.name ??
    t(`code.agent.harness.names.${result.source}`);
  const start = useMutation({
    mutationFn: async ({ project, transfer }: { readonly project: Id; readonly transfer: Id }) => {
      const continued = await api.continueFromClaude(project, transfer);
      await api.setCodeSessionRunsOn(continued.sessionId, runsOnRequestFor(result.source));
      return { project, session: continued.sessionId };
    },
    onSuccess: ({ project, session }) => {
      onOpenSession?.(project, session);
    },
  });
  if (result.state === 'waiting')
    return (
      <Text size="sm" tone="muted">
        {t('code.imports.job.harness.waiting', { name })}
      </Text>
    );
  if (result.state === 'failed')
    return (
      <Callout tone="warning" icon="warning" title={t('code.imports.job.harness.failedTitle', { name })}>
        <Text size="sm">{t('code.imports.job.harness.failed', { reason: result.error ?? '' })}</Text>
      </Callout>
    );
  const failure = start.error === null ? null : toApiErrorBody(start.error);
  return (
    <Stack gap="2">
      <Text size="sm">
        {t('code.imports.job.harness.done', {
          name,
          chats: formatCount(result.chats),
          instructions: formatCount(result.instructionFiles),
          config: formatCount(result.configFiles),
        })}
      </Text>
      {result.error === null ? null : (
        <Text size="sm" tone="muted">
          {t('code.imports.job.harness.warnings', { warnings: result.error })}
        </Text>
      )}
      {onOpenSession === undefined || projectId === null || result.transferId === null || result.chats === 0 ? null : (
        <Inline gap="2" wrap>
          <Button
            icon="play"
            loading={start.isPending}
            onClick={() => {
              if (result.transferId !== null) start.mutate({ project: projectId, transfer: result.transferId });
            }}
          >
            {t('code.imports.job.harness.continue', { name })}
          </Button>
        </Inline>
      )}
      {failure === null ? null : (
        <Callout tone="danger" icon="warning" title={t('code.imports.job.harness.continueFailed', { name })}>
          <Text size="sm">{failure.message}</Text>
        </Callout>
      )}
    </Stack>
  );
}
