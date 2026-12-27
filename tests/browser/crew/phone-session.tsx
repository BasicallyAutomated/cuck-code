/**
 * The phone walk's session (A2.38): the chat kit's PhoneSession over a scripted session — a person's request, the
 * agent's plan, a command, a test run, a checkpoint, a proposed edit and a permission request waiting — with the
 * kit's composer, three changed files (one diff at a time) and a terminal fed in chunks. Every action the cards send
 * is recorded for the walk to read.
 */
import { useMemo, useState } from 'react';
import {
  OneFileDiff,
  PhoneSession,
  ProgressTimeline,
  ReadOnlyTerminal,
  timelineOf,
  waitingCount,
  type PhoneView,
} from '@cuckcode/chat-ui';
import type { AgentPartAction, Message } from '@cuckcode/chat-ui/types';
import { t } from '../../../src/copy/index.ts';
import { AgentComposer, DiffHunks, type ChangedFile, type TerminalSource } from '@cuckcode/ui';

const at = '2026-11-13T12:00:00.000Z';

export const MESSAGES: readonly Message[] = [
  {
    id: 'm1',
    conversationId: 'c1',
    role: 'user',
    content: 'Fix the failing parser test',
    status: 'complete',
    position: 1,
    createdAt: at,
  },
  {
    id: 'm2',
    conversationId: 'c1',
    role: 'assistant',
    content: 'The tokenizer drops the last token. I propose a one-line fix.',
    status: 'complete',
    position: 2,
    createdAt: at,
    parts: [
      {
        type: 'plan',
        id: 'p-plan',
        todos: [
          { id: 't1', content: 'Reproduce', status: 'completed' },
          { id: 't2', content: 'Fix', status: 'in_progress' },
        ],
      },
      {
        type: 'command',
        id: 'p-cmd',
        command: 'pnpm test parser',
        cwd: '.',
        streamId: 's1',
        status: 'failed',
        exitCode: 1,
        output: '1 failed',
        durationMs: 1200,
      },
      {
        type: 'checkpoint',
        id: 'p-cp',
        checkpointId: 'cp1',
        label: 'Before the fix',
        files: ['src/parse.ts'],
        createdAt: at,
        restoredAt: null,
      },
      {
        type: 'file_edit',
        id: 'p-edit',
        path: 'src/parse.ts',
        action: 'modify',
        baseHash: 'aaa',
        hunks: [
          {
            index: 0,
            oldStart: 4,
            oldLines: 1,
            newStart: 4,
            newLines: 1,
            lines: ['-  i < n - 1', '+  i < n'],
            decision: 'pending',
          },
        ],
        status: 'pending',
        summary: 'Keep the last token',
        resultHash: null,
      },
      {
        type: 'permission_request',
        id: 'p-perm',
        action: 'execute',
        tool: 'cmd.run',
        target: 'pnpm test parser',
        cwd: 'packages/parser',
        sessionRule: 'pnpm test:*',
        options: ['allow_once', 'allow_session', 'deny'],
        status: 'pending',
        decision: null,
      },
    ],
  },
];

export const FILES: readonly ChangedFile[] = [
  { path: 'src/parse.ts', state: 'modified', added: 1, removed: 1 },
  { path: 'src/tokens.ts', state: 'modified', added: 3, removed: 0 },
  { path: 'test/parse.test.ts', state: 'added', added: 12, removed: 0 },
];

/** A terminal whose output the walk pushes in chunks. */
export function chunkedSource() {
  const listeners = new Set<(data: string) => void>();
  const source: TerminalSource = {
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  return {
    source,
    push: (data: string) => {
      for (const listener of listeners) listener(data);
    },
  };
}

export function PhoneWalk({
  actions,
  terminal,
  scrollback,
}: {
  readonly actions: AgentPartAction[];
  readonly terminal: TerminalSource;
  readonly scrollback: string;
}) {
  const [view, setView] = useState<PhoneView>('chat');
  const [selected, setSelected] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const entries = useMemo(() => timelineOf(MESSAGES), []);
  return (
    // A phone's screen: the session fills it, as the Code tab's workspace does.
    <div style={{ blockSize: '100dvh', display: 'flex', flexDirection: 'column' }}>
      <PhoneSession
        header={<header style={{ minBlockSize: '48px' }}>Session</header>}
        view={view}
        onViewChange={setView}
        views={[
          {
            value: 'chat',
            count: waitingCount(entries),
            panel: (
              <div style={{ display: 'flex', flexDirection: 'column', flex: '1 1 auto', minBlockSize: 0 }}>
                <ProgressTimeline
                  entries={entries}
                  onAction={(action) => {
                    actions.push(action);
                  }}
                  onViewDiff={(path) => {
                    setSelected(path);
                    setView('changes');
                  }}
                />
                <AgentComposer
                  label={t('code.agent.composer.standard')}
                  value={draft}
                  onChange={setDraft}
                  onSend={() => undefined}
                  onStop={() => undefined}
                />
              </div>
            ),
          },
          {
            value: 'changes',
            panel: (
              <OneFileDiff
                files={FILES}
                selected={selected}
                onSelect={setSelected}
                renderDiff={(file) => (
                  <DiffHunks
                    label={t('ui.chat.phone.diff.of', { path: file.path })}
                    hunks={[
                      {
                        oldStart: 1,
                        oldLines: 1,
                        newStart: 1,
                        newLines: 1,
                        lines: [`-old ${file.path}`, `+new ${file.path}`],
                      },
                    ]}
                  />
                )}
              />
            ),
          },
          {
            value: 'terminal',
            panel: (
              <ReadOnlyTerminal
                label={t('code.panel.terminalName', { number: '1', shell: 'bash' })}
                initialOutput={scrollback}
                source={terminal}
              />
            ),
          },
        ]}
      />
    </div>
  );
}
