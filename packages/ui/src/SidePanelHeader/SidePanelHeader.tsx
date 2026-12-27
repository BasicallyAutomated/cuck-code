/**
 * SidePanelHeader — a side panel's title bar (the props' JSDoc in ../types.ts says when to use it): the title as a
 * heading (it may take focus when the panel opens: `titleRef`), the caller's actions, then Close.
 */
import { t } from '../adapters/strings.ts';
import type { SidePanelHeaderProps } from '../types.ts';
import { Heading } from '../Heading/Heading.tsx';
import { IconButton } from '../IconButton/IconButton.tsx';
import styles from './SidePanelHeader.module.css';

export function SidePanelHeader({
  title,
  headingLevel = 2,
  titleRef,
  actions,
  onClose,
  closeLabel,
}: SidePanelHeaderProps) {
  return (
    <div className={styles['side-panel-header']} data-ui="side-panel-header">
      <div className={styles['title']}>
        <Heading
          level={headingLevel}
          size="md"
          truncate
          tabIndex={-1}
          {...(titleRef === undefined ? {} : { ref: titleRef })}
        >
          {title}
        </Heading>
      </div>
      {actions === undefined && onClose === undefined ? null : (
        <div className={styles['actions']}>
          {actions}
          {onClose === undefined ? null : (
            <IconButton icon="close" variant="ghost" label={closeLabel ?? t('ui.sidePanel.close')} onClick={onClose} />
          )}
        </div>
      )}
    </div>
  );
}
