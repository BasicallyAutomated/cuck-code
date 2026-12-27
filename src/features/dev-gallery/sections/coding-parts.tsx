/**
 * The "Coding parts" gallery section (Wave 5B): the coding agent's part cards — PartCard (the frame), TodoList and
 * AgentPlanCard, FileEditCard, CommandCard, PermissionPrompt, TestRunCard, CheckpointCard — and AgentPartView drawing a
 * reply's parts through the registry inside an AgentPartsProvider. The interactive specimens keep their decisions in
 * local state, so Accept, Reject, Allow and Restore can be tried. Fixed timestamps keep the screenshots stable.
 * Specimens go above the anchor; pnpm component:remove deletes the section again with its last specimen.
 */
import { useState } from 'react';
import type {
  AgentPart,
  AgentPartAction,
  CheckpointPart,
  CommandPart,
  FileEditHunk,
  FileEditPart,
  PermissionRequestPart,
  PlanPart,
  PlanTodo,
  TestRunPart,
} from '../../../api/contract/index.ts';
import type { gallery } from '../../../copy/en/gallery.ts';
import { t } from '../../../copy/index.ts';
import { GallerySection, Specimen } from '../GallerySection.tsx';
import {
  AgentPartView,
  AgentPartsProvider,
  CheckpointCard,
  CommandCard,
  FileEditCard,
  Grid,
  PartCard,
  PermissionPrompt,
  AgentPlanCard,
  Stack,
  TestRunCard,
  Text,
  TodoList,
} from '@cuckcode/ui';

const AT = { saved: '2026-10-14T08:05:00Z', restored: '2026-10-14T08:21:00Z' } as const;

const noop = (): void => undefined;

type SampleKey = keyof (typeof gallery)['codingParts']['sample'];
const sample = (key: SampleKey): string => t(`gallery.codingParts.sample.${key}`);

/** A hunk from sample text (unified-diff lines), its line counts derived from the marks. */
function hunk(index: number, text: string, oldStart: number, newStart: number, decision: FileEditHunk['decision']) {
  const lines = text.split('\n');
  return {
    index,
    oldStart,
    newStart,
    oldLines: lines.filter((line) => !line.startsWith('+')).length,
    newLines: lines.filter((line) => !line.startsWith('-')).length,
    lines,
    decision,
  } satisfies FileEditHunk;
}

function todos(statuses: readonly PlanTodo['status'][]): PlanTodo[] {
  const content = [sample('todoRead'), sample('todoFix'), sample('todoRun')];
  return statuses.map((status, index) => ({ id: `todo-${String(index)}`, content: content[index] ?? '', status }));
}

const planInProgress: PlanPart = { type: 'plan', id: 'plan-1', todos: todos(['completed', 'in_progress', 'pending']) };
const planDone: PlanPart = { type: 'plan', id: 'plan-2', todos: todos(['completed', 'completed', 'completed']) };

function editPart(status: FileEditPart['status'], decisions: readonly FileEditHunk['decision'][]): FileEditPart {
  return {
    type: 'file_edit',
    id: `edit-${status}`,
    path: sample('path'),
    action: 'modify',
    baseHash: 'sha256:0',
    hunks: [
      hunk(0, sample('hunkFix'), 3, 3, decisions[0] ?? 'pending'),
      hunk(1, sample('hunkDoc'), 9, 9, decisions[1] ?? 'pending'),
    ],
    status,
    summary: sample('editSummary'),
    resultHash: status === 'applied' ? 'sha256:1' : null,
  };
}

const newFile: FileEditPart = {
  type: 'file_edit',
  id: 'edit-new',
  path: sample('newPath'),
  action: 'create',
  baseHash: null,
  hunks: [hunk(0, sample('hunkNew'), 0, 1, 'accepted')],
  status: 'applied',
  summary: sample('newSummary'),
  resultHash: 'sha256:2',
};

function commandPart(status: CommandPart['status'], output: string, exitCode: number | null): CommandPart {
  return {
    type: 'command',
    id: `command-${status}`,
    command: status === 'failed' ? sample('longCommand') : sample('command'),
    cwd: '.',
    streamId: `stream-${status}`,
    status,
    exitCode,
    output,
    durationMs: exitCode === null ? null : 1840,
  };
}

function permissionPart(status: PermissionRequestPart['status']): PermissionRequestPart {
  return {
    type: 'permission_request',
    id: `permission-${status}`,
    action: 'execute',
    tool: 'cmd.run',
    target: sample('command'),
    cwd: '.',
    sessionRule: sample('rule'),
    options: ['allow_once', 'allow_session', 'deny'],
    status,
    decision: status === 'allowed' ? 'allow_session' : null,
  };
}

const testFailed: TestRunPart = {
  type: 'test_run',
  id: 'test-failed',
  runId: 'run-1',
  command: sample('command'),
  status: 'failed',
  summary: { total: 5, passed: 4, failed: 1, skipped: 0, durationMs: 1210 },
  failures: [
    {
      fullName: sample('failureName'),
      message: sample('failureMessage'),
      path: sample('failurePath'),
      line: 4,
    },
  ],
};

const testPassed: TestRunPart = {
  ...testFailed,
  id: 'test-passed',
  status: 'passed',
  summary: { total: 5, passed: 5, failed: 0, skipped: 0, durationMs: 980 },
  failures: [],
};

function checkpointPart(restoredAt: string | null): CheckpointPart {
  return {
    type: 'checkpoint',
    id: `checkpoint-${restoredAt === null ? 'saved' : 'restored'}`,
    checkpointId: 'cp-1',
    label: sample('checkpointLabel'),
    files: [sample('checkpointFile'), sample('checkpointTest')],
    createdAt: AT.saved,
    restoredAt,
  };
}

/** A FileEditCard whose decisions apply locally (the server's answer, simulated). */
function EditDemo() {
  const [part, setPart] = useState(() => editPart('pending', []));
  const act = (action: AgentPartAction): void => {
    if (action.kind !== 'edit') return;
    setPart((current) => {
      const hunks = current.hunks.map((one) => {
        const decided = action.hunks?.find((entry) => entry.index === one.index)?.decision;
        if (decided !== undefined) return { ...one, decision: decided };
        if (action.decision !== undefined)
          return { ...one, decision: action.decision === 'accept' ? 'accepted' : 'rejected' };
        return one;
      }) satisfies FileEditHunk[];
      const settled = hunks.every((one) => one.decision !== 'pending');
      const status: FileEditPart['status'] = !settled
        ? 'pending'
        : hunks.some((one) => one.decision === 'accepted')
          ? 'applied'
          : 'rejected';
      return { ...current, hunks, status };
    });
  };
  return <FileEditCard part={part} onAction={act} onOpenDiff={noop} />;
}

/** A PermissionPrompt answered locally. */
function PermissionDemo() {
  const [part, setPart] = useState(() => permissionPart('pending'));
  const act = (action: AgentPartAction): void => {
    if (action.kind !== 'permission') return;
    setPart((current) => ({
      ...current,
      status: action.decision === 'deny' ? 'denied' : 'allowed',
      decision: action.decision,
    }));
  };
  return <PermissionPrompt part={part} onAction={act} mode="ask" />;
}

/** A CheckpointCard restored locally. */
function CheckpointDemo() {
  const [part, setPart] = useState(() => checkpointPart(null));
  return (
    <CheckpointCard
      part={part}
      onAction={() => {
        setPart(checkpointPart(AT.restored));
      }}
    />
  );
}

/** A reply's parts through the registry; actions answered locally through the provider. */
function RegistryDemo() {
  const [parts, setParts] = useState<readonly AgentPart[]>(() => [
    { ...planInProgress, id: 'registry-plan' },
    { ...permissionPart('pending'), id: 'registry-permission' },
    { ...commandPart('running', sample('output'), null), id: 'registry-command' },
  ]);
  const onAction = (action: AgentPartAction): void => {
    if (action.kind !== 'permission') return;
    setParts((current) =>
      current.map((part) =>
        part.type === 'permission_request' && part.id === action.requestId
          ? { ...part, status: action.decision === 'deny' ? 'denied' : 'allowed', decision: action.decision }
          : part,
      ),
    );
  };
  return (
    <AgentPartsProvider value={{ onAction, mode: 'ask' }}>
      <Stack gap="2">
        {parts.map((part) => (
          <AgentPartView key={part.id} part={part} />
        ))}
      </Stack>
    </AgentPartsProvider>
  );
}

export function CodingPartsSection() {
  return (
    <GallerySection name="coding-parts" title={t('gallery.codingParts.title')}>
      <Specimen caption={t('gallery.codingParts.partCard.caption')}>
        <Grid gap="4" minColumn="md">
          <PartCard
            icon="tool"
            kind={t('gallery.codingParts.partCard.kind')}
            subject={sample('path')}
            mono
            status={{ tone: 'success', label: t('ui.code.parts.fileEdit.status.applied') }}
            meta={[{ id: 'saved', label: t('ui.code.parts.checkpoint.created'), time: AT.saved }]}
            actions={[{ id: 'open', label: t('gallery.codingParts.partCard.action'), onSelect: noop }]}
          >
            <Text as="p" size="sm">
              {t('gallery.codingParts.partCard.body')}
            </Text>
          </PartCard>
          <PartCard
            icon="permission"
            kind={t('gallery.codingParts.partCard.kind')}
            status={{ tone: 'accent', label: t('ui.code.parts.permission.status.pending') }}
            emphasis="attention"
          />
          <PartCard icon="plan" kind={t('gallery.codingParts.partCard.kind')} />
        </Grid>
      </Specimen>
      <Specimen caption={t('gallery.codingParts.todoList.caption')}>
        <TodoList label={t('gallery.codingParts.todoList.label')} todos={planInProgress.todos} />
      </Specimen>
      <Specimen caption={t('gallery.codingParts.planCard.caption')}>
        <Grid gap="4" minColumn="md">
          <AgentPlanCard part={planInProgress} />
          <AgentPlanCard part={planDone} />
        </Grid>
      </Specimen>
      <Specimen caption={t('gallery.codingParts.fileEditCard.caption')}>
        <Grid gap="4" minColumn="md">
          <EditDemo />
          <FileEditCard part={editPart('applied', ['accepted', 'rejected'])} onAction={noop} onOpenDiff={noop} />
          <FileEditCard part={newFile} />
        </Grid>
      </Specimen>
      <Specimen caption={t('gallery.codingParts.commandCard.caption')}>
        <Grid gap="4" minColumn="md">
          <CommandCard part={commandPart('running', sample('output'), null)} onAction={noop} />
          <CommandCard part={commandPart('failed', sample('output'), 1)} onAction={noop} />
          <CommandCard part={{ ...commandPart('pending', '', null), command: sample('installCommand') }} />
        </Grid>
      </Specimen>
      <Specimen caption={t('gallery.codingParts.permissionPrompt.caption')}>
        <Grid gap="4" minColumn="md">
          <PermissionDemo />
          <PermissionPrompt part={permissionPart('allowed')} onAction={noop} mode="acceptEdits" />
        </Grid>
      </Specimen>
      <Specimen caption={t('gallery.codingParts.testRunCard.caption')}>
        <Grid gap="4" minColumn="md">
          <TestRunCard part={testFailed} onOpenLocation={noop} />
          <TestRunCard part={testPassed} />
        </Grid>
      </Specimen>
      <Specimen caption={t('gallery.codingParts.checkpointCard.caption')}>
        <Grid gap="4" minColumn="md">
          <CheckpointDemo />
          <CheckpointCard part={checkpointPart(AT.restored)} />
        </Grid>
      </Specimen>
      <Specimen caption={t('gallery.codingParts.agentPartView.caption')}>
        <RegistryDemo />
      </Specimen>
      {/* @gen:specimens:coding-parts */}
    </GallerySection>
  );
}
