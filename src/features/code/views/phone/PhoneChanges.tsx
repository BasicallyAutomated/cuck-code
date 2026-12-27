/**
 * The phone's Changes view (A2.38): the working tree's changed files as a list, and one file's diff at a time (the
 * desk's change review) with Previous and Next. A proposed edit's "See the change" opens its file here.
 */
import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { OneFileDiff } from '@cuckcode/chat-ui';
import { countDiffLines, type ChangedFile } from '@cuckcode/ui';
import { pendingParts } from '../../state/agent.ts';
import { changeEntry, editEntry, useAgentState, useWorkspace } from '../../state/workspace.ts';
import { EditorEntryView } from '../EditorGroup.tsx';
import styles from './phone.module.css';

function useChangedFiles(): readonly ChangedFile[] {
  const { backend, keys } = useWorkspace();
  const status = useQuery({ queryKey: keys.status, queryFn: ({ signal }) => backend.gitStatus(signal) });
  const diff = useQuery({ queryKey: keys.diff(null), queryFn: ({ signal }) => backend.gitDiff({}, signal) });
  return useMemo(() => {
    const hunks = new Map((diff.data?.files ?? []).map((file) => [file.path, file.hunks]));
    return (status.data?.files ?? []).map((file): ChangedFile => {
      const counts = hunks.get(file.path);
      return {
        path: file.path,
        state: file.worktree === 'unmodified' ? file.index : file.worktree,
        ...(file.oldPath === undefined ? {} : { oldPath: file.oldPath }),
        ...(counts === undefined ? {} : countDiffLines(counts)),
      };
    });
  }, [status.data, diff.data]);
}

export function PhoneChanges({
  selected,
  onSelect,
}: {
  readonly selected: string | null;
  readonly onSelect: (path: string | null) => void;
}) {
  const { agent } = useWorkspace();
  const state = useAgentState(agent);
  const changed = useChangedFiles();
  // A proposed edit is not in the working tree yet: it is listed with the changes, and its diff is its review.
  const edits = useMemo(() => {
    const map = new Map<string, string>();
    for (const part of pendingParts(state)) if (part.type === 'file_edit') map.set(part.path, part.id);
    return map;
  }, [state]);
  const files = useMemo<readonly ChangedFile[]>(
    () => [
      ...changed,
      ...[...edits.keys()]
        .filter((path) => !changed.some((file) => file.path === path))
        .map((path): ChangedFile => ({ path, state: 'modified' })),
    ],
    [changed, edits],
  );
  return (
    <div className={styles['fill']}>
      <OneFileDiff
        files={files}
        selected={selected}
        onSelect={onSelect}
        renderDiff={(file) => {
          const partId = edits.get(file.path);
          return (
            <EditorEntryView entry={partId === undefined ? changeEntry(file.path) : editEntry(file.path, partId)} />
          );
        }}
      />
    </div>
  );
}
