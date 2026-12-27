/**
 * A module placed `'tab'` (config/workbench.ts): its own page at `/<module>`, titled by the module, with the panel
 * in the shell's content column. Loaded with the module's code (src/app/workbench/synthesize.ts).
 */
import type { ComponentType } from 'react';
import { useCopy } from '../../copy/index.ts';
import { ShellPage } from '../shell/index.ts';
import type { WorkbenchModule, WorkbenchPanelProps } from './module.ts';
import styles from './workbench.module.css';

/** One page per module Panel: every load of the route gets the same component. */
const MADE = new WeakMap<ComponentType<WorkbenchPanelProps>, ComponentType>();

export function workbenchTabPage(module: WorkbenchModule, Panel: ComponentType<WorkbenchPanelProps>): ComponentType {
  const known = MADE.get(Panel);
  if (known !== undefined) return known;
  function WorkbenchTabPage() {
    const t = useCopy();
    return (
      <ShellPage title={t(module.titleKey)}>
        <div className={styles['content']}>
          <Panel placement="tab" />
        </div>
      </ShellPage>
    );
  }
  MADE.set(Panel, WorkbenchTabPage);
  return WorkbenchTabPage;
}
