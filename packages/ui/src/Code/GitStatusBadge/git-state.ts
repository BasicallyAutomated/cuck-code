/** Working-tree states as the coding workspace decorates them (GitStatusBadge, FileTree's names). */
import type { GitFileState, Tone } from '../../types.ts';

/** The states that draw a decoration (`unmodified` and `ignored` draw nothing). */
export type DecoratedGitState = Exclude<GitFileState, 'unmodified' | 'ignored'>;

/** The tone a state draws its letter (and a FileTree its name) in. */
export const GIT_STATE_TONES: Readonly<Record<DecoratedGitState, Tone>> = {
  modified: 'warning',
  added: 'success',
  untracked: 'success',
  deleted: 'danger',
  conflicted: 'danger',
  renamed: 'accent',
  copied: 'accent',
};

export const isDecorated = (state: GitFileState | null | undefined): state is DecoratedGitState =>
  state !== null && state !== undefined && state !== 'unmodified' && state !== 'ignored';
