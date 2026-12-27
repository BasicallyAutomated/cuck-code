/**
 * The crew above the agent's transcript (A2.7): the crew bar, and the crew panel it opens — inline under the bar on
 * a wide screen, a bottom sheet with one card per row on a phone (§ Subagents you can see › On the phone).
 *
 * Its crew is whatever a host provides through `CodeCrewContext` (the local engine, a scripted crew); otherwise, for
 * a server-hosted session, the sessions transport's (./session-crew.ts). Opening a subagent shows its transcript with
 * the trail back to the session: under the panel on a wide screen, a full sheet on a phone. On a wide screen the bar
 * keeps its place and what opens under it shares the column with the transcript and scrolls on its own
 * (code.module.css `.section`, `.section-body`).
 */
import { lazy, Suspense, useId, useState } from 'react';
import { CrewBar, CrewPanel, SubagentTranscript } from '@cuckcode/chat-ui';
import { useShellLayout } from '../../../../app/shell/index.ts';
import { useServices } from '../../../../app/services.ts';
import { selectSession, useAgentSelector, useWorkspace } from '../../state/workspace.ts';
import { useCodeCrew, type CodeCrewValue } from './context.ts';
import { useSessionCrew } from '../../../../app/code/session-crew.ts';
import { SubagentMessages } from './SubagentMessages.tsx';
import code from '../../code.module.css';

/** The check budget's per-task plans under the panel (A2b.16): a lazy chunk of the check-budget view. */
const CrewChecks = lazy(() => import('../check-budget/CrewChecks.tsx'));

export function CrewSection() {
  const provided = useCodeCrew();
  const { api } = useServices();
  const workspace = useWorkspace();
  const session = useAgentSelector(workspace.agent, selectSession);
  const sessionId = provided === null && session?.toolHost === 'server' ? session.id : null;
  const fromSession = useSessionCrew(api, sessionId);
  const [shown, setShown] = useState<string | null>(null);
  const { layout } = useShellLayout();
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const crew: CodeCrewValue | null =
    provided ??
    (sessionId === null
      ? null
      : { snapshot: fromSession.snapshot, act: fromSession.act, open: setShown, busyIds: fromSession.busyIds });
  if (crew === null) return null;
  const { snapshot } = crew;
  if (snapshot === null || snapshot.members.length === 0) return null;
  const compact = layout === 'compact';
  const opened =
    provided === null && shown !== null ? snapshot.members.find((member) => member.subagentId === shown) : undefined;
  const transcript =
    opened === undefined ? null : (
      <SubagentTranscript
        snapshot={snapshot}
        subagentId={opened.subagentId}
        onNavigate={setShown}
        variant={compact ? 'sheet' : 'split'}
      >
        <SubagentMessages api={api} subagentId={opened.subagentId} version={opened.status} />
      </SubagentTranscript>
    );
  const below = !compact && (open || transcript !== null);
  return (
    <div className={code['section']} data-ui="code-crew">
      <CrewBar
        snapshot={snapshot}
        open={open}
        controls={panelId}
        onToggle={() => {
          setOpen((was) => !was);
        }}
      />
      {compact ? (
        <CrewPanel
          id={panelId}
          variant="sheet"
          open={open}
          onOpenChange={setOpen}
          snapshot={snapshot}
          onAction={crew.act}
          onOpen={(id) => {
            setOpen(false);
            crew.open(id);
          }}
          {...(crew.busyIds === undefined ? {} : { busyIds: crew.busyIds })}
        />
      ) : null}
      {compact ? (
        transcript
      ) : below ? (
        <div className={code['section-body']}>
          {open ? (
            <CrewPanel
              id={panelId}
              variant="inline"
              snapshot={snapshot}
              onAction={crew.act}
              onOpen={crew.open}
              {...(crew.busyIds === undefined ? {} : { busyIds: crew.busyIds })}
            />
          ) : null}
          {open && sessionId !== null ? (
            <Suspense fallback={null}>
              <CrewChecks projectId={workspace.project.id} sessionId={sessionId} />
            </Suspense>
          ) : null}
          {transcript}
        </div>
      ) : null}
    </div>
  );
}
