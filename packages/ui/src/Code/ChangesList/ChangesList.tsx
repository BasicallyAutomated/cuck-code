/**
 * ChangesList — changed files as a named list: each row a FileLabel (icon, name, folder, git state), the DiffStat
 * when its counts are known, and a rename's old path. With `onSelect` each row is a button (the `item` palette) and
 * the selected one is `aria-current`; without, the rows are text.
 */
import { t } from '../../adapters/strings.ts';
import type { ChangedFile, ChangesListProps } from '../../types.ts';
import { cx } from '../../lib/cx.ts';
import { Pressable } from '../../primitives/Pressable.tsx';
import { DiffStat } from '../DiffStat/DiffStat.tsx';
import { FileLabel } from '../FileLabel/FileLabel.tsx';
import styles from './ChangesList.module.css';

function RowContent({ file }: { readonly file: ChangedFile }) {
  return (
    <>
      <span className={styles['label']}>
        <FileLabel path={file.path} git={file.state} />
        {file.oldPath === undefined ? null : (
          <span className={styles['old-path']}>{t('ui.codeWorkspace.changes.renamed', { path: file.oldPath })}</span>
        )}
      </span>
      {file.added === undefined || file.removed === undefined ? null : (
        <DiffStat added={file.added} removed={file.removed} />
      )}
    </>
  );
}

export function ChangesList({ label, files, selectedPath = null, onSelect, empty }: ChangesListProps) {
  if (files.length === 0) {
    return (
      <p className={styles['empty']} data-ui="changes-list">
        {empty ?? t('ui.codeWorkspace.changes.empty')}
      </p>
    );
  }
  return (
    <ul className={styles['changes-list']} aria-label={label} data-ui="changes-list">
      {files.map((file) => (
        <li key={file.path} className={styles['item']}>
          {onSelect === undefined ? (
            <span className={styles['row']}>
              <RowContent file={file} />
            </span>
          ) : (
            <Pressable
              appearance="item"
              inset
              className={cx(styles['row'], styles['button'])}
              aria-current={file.path === selectedPath ? 'true' : undefined}
              data-ui="changes-list-row"
              onClick={() => {
                onSelect(file);
              }}
            >
              <RowContent file={file} />
            </Pressable>
          )}
        </li>
      ))}
    </ul>
  );
}
