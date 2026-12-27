/**
 * GitStatusBadge — a file's working-tree state as git's letter (M, A, D, R, C, U, !) in the change's tone, with the
 * state's name for assistive technology (the letter itself is hidden from it). Nothing for `unmodified` and `ignored`.
 */
import { t } from '../../adapters/strings.ts';
import type { GitStatusBadgeProps } from '../../types.ts';
import { cx } from '../../lib/cx.ts';
import hidden from '../../primitives/visually-hidden.module.css';
import { GIT_STATE_TONES, isDecorated } from './git-state.ts';
import styles from './GitStatusBadge.module.css';

export function GitStatusBadge({ state }: GitStatusBadgeProps) {
  if (!isDecorated(state)) return null;
  return (
    <span className={cx(styles['git-status-badge'], styles[GIT_STATE_TONES[state]])} data-ui="git-status-badge">
      <span aria-hidden="true">{t(`ui.code.tree.gitLetter.${state}`)}</span>
      <span className={hidden['visually-hidden']}>{t(`ui.code.tree.git.${state}`)}</span>
    </span>
  );
}
