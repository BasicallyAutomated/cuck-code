/** The Forks tab: who is here and the handoff (A5.7), then forks and replays (A5.13), for the open session. */
import { EmptyState, ScrollArea, Stack } from '@cuckcode/ui';
import { useCopy } from '../../../../copy/index.ts';
import { selectSessionId, useAgentSelector, useWorkspace } from '../../state/workspace.ts';
import { ForksSection } from './ForksSection.tsx';
import { TogetherSection } from './TogetherSection.tsx';

export function WorkTogetherView() {
  const t = useCopy();
  const { agent } = useWorkspace();
  const sessionId = useAgentSelector(agent, selectSessionId);
  if (sessionId === null)
    return (
      <EmptyState icon="agent" title={t('code.forks.emptyTitle')} description={t('code.forks.emptyDescription')} />
    );
  return (
    <ScrollArea label={t('code.forks.label')} focusable>
      <Stack gap="4">
        <TogetherSection sessionId={sessionId} />
        <ForksSection sessionId={sessionId} />
      </Stack>
    </ScrollArea>
  );
}
