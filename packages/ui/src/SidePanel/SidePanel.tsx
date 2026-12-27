/**
 * SidePanel — a panel beside the main content (the props' JSDoc in ../types.ts says when to use it): its header on
 * top, then a ScrollArea body that scrolls on its own, a keyboard-scrollable region named by `label` (one name, one
 * region: the header's heading names the panel to sighted people).
 */
import type { SidePanelProps } from '../types.ts';
import { ScrollArea } from '../ScrollArea/ScrollArea.tsx';
import styles from './SidePanel.module.css';

export function SidePanel({ header, children, label }: SidePanelProps) {
  return (
    <div className={styles['side-panel']} data-ui="side-panel">
      <div className={styles['header']}>{header}</div>
      <div className={styles['body']}>
        <ScrollArea label={label} focusable>
          <div className={styles['content']}>{children}</div>
        </ScrollArea>
      </div>
    </div>
  );
}
