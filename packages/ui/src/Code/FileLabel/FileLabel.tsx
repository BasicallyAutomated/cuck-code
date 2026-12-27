/**
 * FileLabel — a file named the way the coding workspace names files: its type icon, its name, then the folder it is
 * in (muted, truncated first), and its git state. One line; the name never truncates before the folder does.
 */
import type { FileLabelProps } from '../../types.ts';
import { Icon } from '../../Icon/Icon.tsx';
import { fileIconName } from '../file-icons.ts';
import { GitStatusBadge } from '../GitStatusBadge/GitStatusBadge.tsx';
import { splitPath } from './split-path.ts';
import styles from './FileLabel.module.css';

export function FileLabel({ path, icon, showDirectory = true, git }: FileLabelProps) {
  const { name, directory } = splitPath(path);
  return (
    <span className={styles['file-label']} data-ui="file-label">
      <span className={styles['icon']}>
        <Icon name={icon ?? fileIconName(path)} size="sm" />
      </span>
      <span className={styles['name']}>{name}</span>
      {showDirectory && directory !== '' ? <span className={styles['directory']}>{directory}</span> : null}
      {git === null || git === undefined ? null : <GitStatusBadge state={git} />}
    </span>
  );
}
