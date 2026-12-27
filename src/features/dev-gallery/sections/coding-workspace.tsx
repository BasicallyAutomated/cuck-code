/**
 * The "Coding workspace" gallery section: the Code tab's frame and panels — WorkspaceLayout (every slot; editor only),
 * ChatTranscript (a turn with its part cards; empty), AgentComposer (a draft with the mode; running; disabled),
 * PermissionModeSelect, ChangesList (selectable; read-only; empty), CommitBox (ready; nothing to commit; hooks on and
 * committing; failed), BranchSwitcher (on a branch; detached) and SearchQueryBar (idle; searching).
 * Specimens go above the anchor; pnpm component:remove deletes the section again with its last specimen.
 */
import { useState } from 'react';
import type { PermissionMode, PlanPart } from '../../../api/contract/index.ts';
import { t } from '../../../copy/index.ts';
import { GallerySection, Specimen } from '../GallerySection.tsx';
import {
  AgentComposer,
  AgentPartView,
  BranchSwitcher,
  ChangesList,
  CodePane,
  CommitBox,
  EmptyState,
  PermissionModeSelect,
  SearchQueryBar,
  Stack,
  StatusBar,
  Text,
  WorkspaceLayout,
  type ChangedFile,
  type CodeSearchOptions,
} from '@cuckcode/ui';
import { ChatTranscript, MessageFrame } from '@cuckcode/chat-ui';
import styles from './coding-workspace.module.css';

const noop = (): void => undefined;

function Pane({
  title,
  body,
  icon,
}: {
  readonly title: string;
  readonly body: string;
  readonly icon: 'folder' | 'fileCode' | 'terminal' | 'assistant';
}) {
  return (
    <CodePane title={title} icon={icon}>
      <Text tone="muted">{body}</Text>
    </CodePane>
  );
}

function WorkspaceLayoutSpecimen() {
  const copy = (key: 'sidebar' | 'editor' | 'panel' | 'assistant') =>
    t(`gallery.codingWorkspace.workspaceLayout.${key}`);
  const body = (key: 'sidebarBody' | 'editorBody' | 'panelBody' | 'assistantBody') =>
    t(`gallery.codingWorkspace.workspaceLayout.${key}`);
  const status = (
    <StatusBar
      label={t('gallery.codingWorkspace.workspaceLayout.label')}
      branch={t('gallery.codingWorkspace.workspaceLayout.branch')}
      problems={{ errors: 1, warnings: 0 }}
      mode="ask"
    />
  );
  return (
    <Stack gap="6">
      <div className={styles['frame']}>
        <WorkspaceLayout
          label={t('gallery.codingWorkspace.workspaceLayout.label')}
          sidebar={<Pane title={copy('sidebar')} body={body('sidebarBody')} icon="folder" />}
          editor={<Pane title={copy('editor')} body={body('editorBody')} icon="fileCode" />}
          panel={<Pane title={copy('panel')} body={body('panelBody')} icon="terminal" />}
          assistant={<Pane title={copy('assistant')} body={body('assistantBody')} icon="assistant" />}
          statusBar={status}
        />
      </div>
      <div className={styles['frame-short']}>
        <WorkspaceLayout
          label={t('gallery.codingWorkspace.workspaceLayout.closedLabel')}
          sidebar={<Pane title={copy('sidebar')} body={body('sidebarBody')} icon="folder" />}
          editor={<Pane title={copy('editor')} body={body('editorBody')} icon="fileCode" />}
        />
      </div>
    </Stack>
  );
}

const PLAN: PlanPart = {
  type: 'plan',
  id: 'gallery-plan',
  todos: [
    { id: 'read', content: t('gallery.codingWorkspace.agentTranscript.todoRead'), status: 'completed' },
    { id: 'fix', content: t('gallery.codingWorkspace.agentTranscript.todoFix'), status: 'completed' },
    { id: 'run', content: t('gallery.codingWorkspace.agentTranscript.todoRun'), status: 'completed' },
  ],
};

function ChatTranscriptSpecimen() {
  return (
    <Stack gap="6">
      <div className={styles['frame-short']}>
        <ChatTranscript label={t('gallery.codingWorkspace.agentTranscript.label')}>
          <MessageFrame variant="user" author={t('gallery.codingWorkspace.agentTranscript.you')} headingLevel={3}>
            <Text as="p">{t('gallery.codingWorkspace.agentTranscript.ask')}</Text>
          </MessageFrame>
          <MessageFrame
            variant="assistant"
            author={t('gallery.codingWorkspace.agentTranscript.agent')}
            headingLevel={3}
            mark="accent"
          >
            <Stack gap="2">
              <AgentPartView part={PLAN} />
              <Text as="p">{t('gallery.codingWorkspace.agentTranscript.reply')}</Text>
            </Stack>
          </MessageFrame>
        </ChatTranscript>
      </div>
      <div className={styles['frame-short']}>
        <ChatTranscript
          label={t('gallery.codingWorkspace.agentTranscript.emptyLabel')}
          isEmpty
          empty={
            <EmptyState
              icon="assistant"
              title={t('gallery.codingWorkspace.agentTranscript.emptyTitle')}
              description={t('gallery.codingWorkspace.agentTranscript.emptyDescription')}
            />
          }
        />
      </div>
    </Stack>
  );
}

function AgentComposerSpecimen() {
  const [value, setValue] = useState<string>(() => t('gallery.codingWorkspace.agentComposer.draft'));
  const [mode, setMode] = useState<PermissionMode>('ask');
  const [running, setRunning] = useState(false);
  return (
    <Stack gap="4">
      <AgentComposer
        label={t('gallery.codingWorkspace.agentComposer.label')}
        placeholder={t('gallery.codingWorkspace.agentComposer.placeholder')}
        value={value}
        onChange={setValue}
        onSend={() => {
          setRunning(true);
        }}
        onStop={() => {
          setRunning(false);
        }}
        running={running}
        mode={mode}
        onModeChange={setMode}
      />
      <AgentComposer
        label={t('gallery.codingWorkspace.agentComposer.label')}
        value=""
        onChange={noop}
        onSend={noop}
        onStop={noop}
        running
      />
      <AgentComposer
        label={t('gallery.codingWorkspace.agentComposer.label')}
        placeholder={t('gallery.codingWorkspace.agentComposer.placeholder')}
        value=""
        onChange={noop}
        onSend={noop}
        onStop={noop}
        disabled
      />
    </Stack>
  );
}

function PermissionModeSelectSpecimen() {
  const [mode, setMode] = useState<PermissionMode>('acceptEdits');
  const [withBypass, setWithBypass] = useState<PermissionMode>('bypass');
  return (
    <div className={styles['narrow']}>
      <Stack gap="3">
        <PermissionModeSelect
          label={t('gallery.codingWorkspace.permissionModeSelect.label')}
          description={t('gallery.codingWorkspace.permissionModeSelect.description')}
          value={mode}
          onChange={setMode}
        />
        <PermissionModeSelect
          label={t('gallery.codingWorkspace.permissionModeSelect.bypassLabel')}
          value={withBypass}
          onChange={setWithBypass}
          modes={['ask', 'acceptEdits', 'plan', 'bypass']}
        />
      </Stack>
    </div>
  );
}

function changedFiles(): readonly ChangedFile[] {
  return [
    { path: t('gallery.codingWorkspace.changesList.math'), state: 'modified', added: 1, removed: 1 },
    { path: t('gallery.codingWorkspace.changesList.test'), state: 'modified', added: 6, removed: 0 },
    { path: t('gallery.codingWorkspace.changesList.added'), state: 'untracked', added: 3, removed: 0 },
    {
      path: t('gallery.codingWorkspace.changesList.renamed'),
      oldPath: t('gallery.codingWorkspace.changesList.renamedFrom'),
      state: 'renamed',
    },
    { path: t('gallery.codingWorkspace.changesList.deleted'), state: 'deleted', added: 0, removed: 12 },
  ];
}

function ChangesListSpecimen() {
  const files = changedFiles();
  const [selected, setSelected] = useState<string | null>(files[0]?.path ?? null);
  return (
    <div className={styles['narrow']}>
      <Stack gap="4">
        <ChangesList
          label={t('gallery.codingWorkspace.changesList.label')}
          files={files}
          selectedPath={selected}
          onSelect={(file) => {
            setSelected(file.path);
          }}
        />
        <ChangesList label={t('gallery.codingWorkspace.changesList.readOnlyLabel')} files={files.slice(0, 2)} />
        <ChangesList label={t('gallery.codingWorkspace.changesList.emptyLabel')} files={[]} />
      </Stack>
    </div>
  );
}

function CommitBoxSpecimen() {
  const [message, setMessage] = useState<string>(() => t('gallery.codingWorkspace.commitBox.message'));
  return (
    <div className={styles['narrow']}>
      <Stack gap="6">
        <CommitBox value={message} onChange={setMessage} onCommit={noop} fileCount={2} />
        <CommitBox value="" onChange={noop} onCommit={noop} fileCount={0} />
        <CommitBox
          value={t('gallery.codingWorkspace.commitBox.message')}
          onChange={noop}
          onCommit={noop}
          fileCount={1}
          runsHooks
          pending
        />
        <CommitBox
          value={t('gallery.codingWorkspace.commitBox.message')}
          onChange={noop}
          onCommit={noop}
          fileCount={1}
          error={t('gallery.codingWorkspace.commitBox.error')}
        />
      </Stack>
    </div>
  );
}

function BranchSwitcherSpecimen() {
  const branches = [
    t('gallery.codingWorkspace.branchSwitcher.main'),
    t('gallery.codingWorkspace.branchSwitcher.feature'),
    t('gallery.codingWorkspace.branchSwitcher.release'),
  ];
  const [current, setCurrent] = useState<string>(branches[0] ?? '');
  return (
    <div className={styles['narrow']}>
      <Stack gap="3">
        <BranchSwitcher branches={branches} current={current} onSwitch={setCurrent} onCreate={noop} />
        <BranchSwitcher branches={branches} current={null} onSwitch={noop} />
      </Stack>
    </div>
  );
}

function SearchQueryBarSpecimen() {
  const [query, setQuery] = useState<string>(() => t('gallery.codingWorkspace.searchQueryBar.query'));
  const [options, setOptions] = useState<CodeSearchOptions>(() => ({
    caseSensitive: true,
    regex: false,
    include: t('gallery.codingWorkspace.searchQueryBar.include'),
  }));
  return (
    <div className={styles['narrow']}>
      <Stack gap="6">
        <SearchQueryBar
          query={query}
          onQueryChange={setQuery}
          options={options}
          onOptionsChange={setOptions}
          onSearch={noop}
        />
        <SearchQueryBar
          query={t('gallery.codingWorkspace.searchQueryBar.query')}
          onQueryChange={noop}
          options={{ caseSensitive: false, regex: true, include: '' }}
          onOptionsChange={noop}
          onSearch={noop}
          pending
        />
      </Stack>
    </div>
  );
}

export function CodingWorkspaceSection() {
  return (
    <GallerySection name="coding-workspace" title={t('gallery.codingWorkspace.title')}>
      <Specimen caption={t('gallery.codingWorkspace.workspaceLayout.caption')}>
        <WorkspaceLayoutSpecimen />
      </Specimen>
      <Specimen caption={t('gallery.codingWorkspace.agentTranscript.caption')}>
        <ChatTranscriptSpecimen />
      </Specimen>
      <Specimen caption={t('gallery.codingWorkspace.agentComposer.caption')}>
        <AgentComposerSpecimen />
      </Specimen>
      <Specimen caption={t('gallery.codingWorkspace.permissionModeSelect.caption')}>
        <PermissionModeSelectSpecimen />
      </Specimen>
      <Specimen caption={t('gallery.codingWorkspace.changesList.caption')}>
        <ChangesListSpecimen />
      </Specimen>
      <Specimen caption={t('gallery.codingWorkspace.commitBox.caption')}>
        <CommitBoxSpecimen />
      </Specimen>
      <Specimen caption={t('gallery.codingWorkspace.branchSwitcher.caption')}>
        <BranchSwitcherSpecimen />
      </Specimen>
      <Specimen caption={t('gallery.codingWorkspace.searchQueryBar.caption')}>
        <SearchQueryBarSpecimen />
      </Specimen>
      {/* @gen:specimens:coding-workspace */}
    </GallerySection>
  );
}
