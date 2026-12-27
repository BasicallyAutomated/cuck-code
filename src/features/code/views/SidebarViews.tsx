/**
 * The side bar's views: Search (SearchQueryBar over SearchResults), Changes (the git panel: BranchSwitcher,
 * ChangesList, CommitBox) and Checkpoints (the agent's CheckpointCards, with "undo the agent's last change"), as the
 * panel registry's built-in `sidebar` entries (`SIDEBAR_PANELS` in ../panels/builtin.ts; ../panels/registry.ts adds
 * the lanes'). Files is ./explorer/ExplorerView.tsx. Data through the workspace backend; visuals from packages/ui/src.
 */
import { useMutation, useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import type { CodeSearchQuery } from '../../../api/contract/index.ts';
import { toApiErrorBody } from '../../../app/shell/index.ts';
import { useCopy } from '../../../copy/index.ts';
import {
  AgentPartsProvider,
  BranchSwitcher,
  Button,
  ChangesList,
  CheckpointCard,
  CommitBox,
  EmptyState,
  ErrorState,
  FieldsDialog,
  ScrollArea,
  SearchResults,
  SearchQueryBar,
  Skeleton,
  Stack,
  Text,
  countDiffLines,
  useConfirm,
  useToast,
  type ChangedFile,
  type CodeSearchOptions,
} from '@cuckcode/ui';
import { checkpointsOf } from '../state/agent.ts';
import { changeEntry, selectBusyIds, selectMessages, useAgentSelector, useWorkspace } from '../state/workspace.ts';
import styles from '../code.module.css';

/** The new-branch dialog's field id prefix. */
const BRANCH_FIELDS = 'code-new-branch';

const NO_OPTIONS: CodeSearchOptions = { caseSensitive: false, regex: false, include: '' };

export function SearchView() {
  const t = useCopy();
  const { backend, keys, openFile } = useWorkspace();
  const [text, setText] = useState('');
  const [options, setOptions] = useState<CodeSearchOptions>(NO_OPTIONS);
  const [submitted, setSubmitted] = useState<CodeSearchQuery | null>(null);
  const results = useQuery({
    queryKey: keys.search(submitted ?? { q: '' }),
    queryFn: ({ signal }) => backend.search(submitted ?? { q: '' }, signal),
    enabled: submitted !== null,
  });
  return (
    <div className={styles['sidebar-view']}>
      <SearchQueryBar
        query={text}
        onQueryChange={setText}
        options={options}
        onOptionsChange={setOptions}
        pending={submitted !== null && results.isFetching}
        onSearch={() => {
          setSubmitted({
            q: text.trim(),
            ...(options.regex ? { regex: true } : {}),
            ...(options.caseSensitive ? { caseSensitive: true } : {}),
            ...(options.include.trim() === '' ? {} : { include: options.include.trim() }),
          });
        }}
      />
      <div className={styles['fill']}>
        {submitted === null ? (
          <Text tone="muted">{t('code.search.prompt')}</Text>
        ) : results.status === 'pending' ? (
          <Skeleton lines={4} />
        ) : results.status === 'error' ? (
          <ErrorState
            compact
            title={t('code.search.errorTitle')}
            error={toApiErrorBody(results.error)}
            onRetry={() => void results.refetch()}
          />
        ) : results.data.matches.length === 0 ? (
          <Text tone="muted">{t('code.search.none')}</Text>
        ) : (
          <SearchResults
            label={t('code.search.results')}
            matches={results.data.matches}
            query={submitted.q}
            regex={submitted.regex === true}
            caseSensitive={submitted.caseSensitive === true}
            truncated={results.data.truncated}
            onOpen={(match) => {
              openFile(match.path, { line: match.line, column: match.column });
            }}
          />
        )}
      </div>
    </div>
  );
}

/** The changed files with their counts (one diff of the whole working tree). */
function useChangedFiles() {
  const { backend, keys } = useWorkspace();
  const status = useQuery({ queryKey: keys.status, queryFn: ({ signal }) => backend.gitStatus(signal) });
  const diff = useQuery({ queryKey: keys.diff(null), queryFn: ({ signal }) => backend.gitDiff({}, signal) });
  const files = useMemo<readonly ChangedFile[]>(() => {
    const hunks = new Map((diff.data?.files ?? []).map((file) => [file.path, file.hunks]));
    return (status.data?.files ?? []).map((file) => {
      const counts = hunks.get(file.path);
      return {
        path: file.path,
        state: file.worktree === 'unmodified' ? file.index : file.worktree,
        ...(file.oldPath === undefined ? {} : { oldPath: file.oldPath }),
        ...(counts === undefined ? {} : countDiffLines(counts)),
      };
    });
  }, [status.data, diff.data]);
  return { status, files };
}

export function ChangesView({ onOpenChange }: { readonly onOpenChange?: (path: string) => void }) {
  const t = useCopy();
  const toast = useToast();
  const { backend, keys, switches, project, editor, refresh } = useWorkspace();
  const { status, files } = useChangedFiles();
  const branches = useQuery({ queryKey: keys.branches, queryFn: ({ signal }) => backend.branches(signal) });
  const [message, setMessage] = useState('');
  const [creating, setCreating] = useState(false);
  const active = editor.entries.find((entry) => entry.id === editor.activeId);

  const commit = useMutation({
    mutationFn: () => backend.commit({ message: message.trim() }),
    onSuccess: (result) => {
      setMessage('');
      toast.show({
        title: t('code.changes.committed', { sha: result.commit.shortSha, subject: result.commit.subject }),
        tone: 'success',
      });
      // What was committed is no longer a change to review: its review and change tabs close (the Review tab stayed
      // open on the committed file, overnight 2026-11-19). Files stay open.
      for (const entry of editor.entries) if (entry.kind !== 'file') editor.close(entry.id);
      refresh([]);
    },
  });
  const switchBranch = useMutation({
    mutationFn: (name: string) => backend.switchBranch({ name }),
    onSuccess: (branch) => {
      toast.show({ title: t('code.changes.switched', { branch: branch.name }), tone: 'success' });
      refresh([]);
    },
    onError: (error) => {
      toast.show({
        title: t('code.changes.switchFailed'),
        description: t(`errors.code.${toApiErrorBody(error).code}`),
        tone: 'danger',
      });
    },
  });
  const createBranch = useMutation({
    mutationFn: (name: string) => backend.createBranch({ name, switch: true }),
    onSuccess: (branch) => {
      setCreating(false);
      toast.show({ title: t('code.changes.branchCreated', { branch: branch.name }), tone: 'success' });
      refresh([]);
    },
  });

  if (status.status === 'pending') return <Skeleton lines={5} />;
  if (status.status === 'error') {
    return (
      <ErrorState
        compact
        title={t('code.changes.errorTitle')}
        error={toApiErrorBody(status.error)}
        onRetry={() => void status.refetch()}
      />
    );
  }
  const open = (path: string): void => {
    if (onOpenChange) onOpenChange(path);
    else editor.open(changeEntry(path));
  };
  return (
    <div className={styles['sidebar-view']}>
      {switches.git && branches.data ? (
        <BranchSwitcher
          branches={branches.data.branches.map((branch) => branch.name)}
          current={branches.data.current}
          disabled={switchBranch.isPending}
          onSwitch={(name) => {
            switchBranch.mutate(name);
          }}
          onCreate={() => {
            setCreating(true);
          }}
        />
      ) : null}
      <ChangesList
        label={t('code.changes.list')}
        files={files}
        empty={t('code.changes.clean')}
        selectedPath={active?.kind === 'change' ? active.path : null}
        onSelect={(file) => {
          open(file.path);
        }}
      />
      {switches.git ? (
        <CommitBox
          value={message}
          onChange={setMessage}
          fileCount={files.length}
          runsHooks={project.settings.runGitHooks}
          pending={commit.isPending}
          {...(commit.isError ? { error: t(`errors.code.${toApiErrorBody(commit.error).code}`) } : {})}
          onCommit={() => {
            commit.mutate();
          }}
        />
      ) : null}
      {creating ? (
        <FieldsDialog
          idPrefix={BRANCH_FIELDS}
          title={t('code.changes.newBranch.title')}
          submitLabel={t('code.changes.newBranch.submit')}
          fields={[
            {
              key: 'name',
              label: t('code.changes.newBranch.name'),
              required: t('code.changes.newBranch.nameRequired'),
            },
          ]}
          pending={createBranch.isPending}
          onSubmit={(values) => {
            createBranch.mutate(values.name.trim());
          }}
          onClose={() => {
            setCreating(false);
          }}
        />
      ) : null}
    </div>
  );
}

export function CheckpointsView() {
  const t = useCopy();
  const toast = useToast();
  const confirm = useConfirm();
  const { agent } = useWorkspace();
  const messages = useAgentSelector(agent, selectMessages);
  const busyIds = useAgentSelector(agent, selectBusyIds);
  const checkpoints = useMemo(() => checkpointsOf({ messages }), [messages]);
  const latest = [...checkpoints].reverse().find((checkpoint) => checkpoint.restoredAt === null);
  const value = useMemo(
    () => ({
      onAction: (action: Parameters<typeof agent.act>[0]) => {
        void agent.act(action);
      },
      busyIds,
    }),
    [agent, busyIds],
  );
  if (checkpoints.length === 0) {
    return (
      <EmptyState
        icon="checkpoint"
        title={t('code.checkpoints.empty.title')}
        description={t('code.checkpoints.empty.description')}
      />
    );
  }
  const undo = async (): Promise<void> => {
    if (!latest) return;
    const yes = await confirm({
      title: t('code.checkpoints.undoConfirm.title'),
      description: t('code.checkpoints.undoConfirm.description', { label: latest.label }),
      confirmLabel: t('code.checkpoints.undoConfirm.confirm'),
      tone: 'danger',
    });
    if (!yes) return;
    await agent.act({ kind: 'restore', checkpointId: latest.checkpointId });
    toast.show({ title: t('code.checkpoints.restored', { label: latest.label }), tone: 'success' });
  };
  return (
    <ScrollArea label={t('code.checkpoints.label')} focusable>
      <Stack gap="3">
        {latest ? (
          <Button
            variant="secondary"
            icon="checkpoint"
            onClick={() => {
              void undo();
            }}
          >
            {t('code.checkpoints.undo')}
          </Button>
        ) : null}
        <AgentPartsProvider value={value}>
          {[...checkpoints].reverse().map((checkpoint) => (
            <CheckpointCard
              key={checkpoint.id}
              part={checkpoint}
              busy={busyIds.has(checkpoint.id)}
              onAction={value.onAction}
            />
          ))}
        </AgentPartsProvider>
      </Stack>
    </ScrollArea>
  );
}
