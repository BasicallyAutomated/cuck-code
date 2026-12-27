/**
 * The crew walks' harness: the REAL runtime crew (`@cuckcode/agent-runtime/subagents` over `createRuntime`, a
 * scripted model and fake ports) drawn by the chat kit's crew bar, panel and transcript view through the Code tab's
 * one adapter (`crewSnapshotOf`). A subagent's question to the person shows in the parent as an approval card,
 * labelled with who asked. Nothing is mocked between the crew and the screen.
 */
import { useEffect, useState } from 'react';
import type { Crew } from '../../../packages/agent-runtime/src/subagents/index.ts';
import type { AskedBy } from '../../../packages/agent-runtime/src/subagents/types.ts';
import type { ActionRequest, PersonDecision } from '../../../packages/agent-runtime/src/index.ts';
import {
  PhoneApprovalCard,
  CrewBar,
  CrewPanel,
  CrewSplit,
  SubagentTranscript,
  type CrewSnapshot,
} from '@cuckcode/chat-ui';
import { actOnCrew, crewSnapshotOf } from '../../../src/features/code/views/crew/snapshot.ts';

export interface Question {
  readonly by: AskedBy;
  readonly request: ActionRequest;
  readonly answer: (decision: PersonDecision) => void;
}

/** Where the crew's questions wait for the walk to answer them. */
export function questionBox() {
  const listeners = new Set<(questions: readonly Question[]) => void>();
  let questions: Question[] = [];
  const publish = (): void => {
    for (const listener of listeners) listener(questions);
  };
  return {
    ask(by: AskedBy, request: ActionRequest): Promise<PersonDecision> {
      return new Promise((resolve) => {
        const question: Question = {
          by,
          request,
          answer: (decision) => {
            questions = questions.filter((entry) => entry !== question);
            publish();
            resolve(decision);
          },
        };
        questions = [...questions, question];
        publish();
      });
    },
    subscribe(listener: (questions: readonly Question[]) => void): () => void {
      listeners.add(listener);
      listener(questions);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export function CrewWalk({
  crew,
  questions,
  phone,
}: {
  readonly crew: Crew;
  readonly questions: ReturnType<typeof questionBox>;
  readonly phone: boolean;
}) {
  const [snapshot, setSnapshot] = useState<CrewSnapshot>(() => crewSnapshotOf(crew.snapshot()));
  const [asked, setAsked] = useState<readonly Question[]>([]);
  const [open, setOpen] = useState(!phone);
  const [shown, setShown] = useState<string | null>(null);
  useEffect(
    () =>
      crew.subscribe((state) => {
        setSnapshot(crewSnapshotOf(state));
      }),
    [crew],
  );
  useEffect(() => questions.subscribe(setAsked), [questions]);
  const parent = (
    <div data-testid="parent">
      <CrewBar
        snapshot={snapshot}
        open={open}
        controls="crew-panel"
        onToggle={() => {
          setOpen((was) => !was);
        }}
      />
      {asked.map((question) => (
        <PhoneApprovalCard
          key={question.request.target}
          askedBy={question.by.title}
          part={{
            type: 'permission_request',
            id: `q-${question.by.subagentId}`,
            action: 'edit',
            tool: question.request.tool,
            target: question.request.target,
            cwd: null,
            sessionRule: 'edits',
            options: ['allow_once', 'allow_session', 'deny'],
            status: 'pending',
            decision: null,
          }}
          onAction={(action) => {
            if (action.kind === 'permission') question.answer(action.decision);
          }}
        />
      ))}
      {phone ? (
        <CrewPanel
          id="crew-panel"
          variant="sheet"
          open={open}
          onOpenChange={setOpen}
          snapshot={snapshot}
          onAction={(action) => {
            actOnCrew(crew, action);
          }}
          onOpen={(id) => {
            setOpen(false);
            setShown(id);
          }}
        />
      ) : open ? (
        <CrewPanel
          id="crew-panel"
          variant="inline"
          snapshot={snapshot}
          onAction={(action) => {
            actOnCrew(crew, action);
          }}
          onOpen={setShown}
        />
      ) : null}
    </div>
  );
  const transcript =
    shown === null ? null : (
      <SubagentTranscript
        snapshot={snapshot}
        subagentId={shown}
        onNavigate={setShown}
        variant={phone ? 'sheet' : 'split'}
      >
        <p data-testid="transcript-body">{shown}</p>
      </SubagentTranscript>
    );
  return phone ? (
    <div>
      {parent}
      {transcript}
    </div>
  ) : (
    <div style={{ blockSize: '760px' }}>
      <CrewSplit parent={parent} open={transcript} />
    </div>
  );
}
