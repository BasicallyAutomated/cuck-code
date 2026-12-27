/**
 * WorkspaceLayout — an IDE's frame: three nested SplitPanes (the side bar | the rest; the editor column | the
 * assistant; the editor over the bottom panel) above a status bar. The editor column keeps its element while the
 * panel and the assistant open and close (a SplitPane's primary never remounts), so the editor keeps its undo history;
 * the side bar is meant to stay (Enter on its separator collapses it), since opening it moves the rest one level in.
 * Sizes are percents per split: controlled (`sizes`), or kept here from `defaultSizes`; `onSizesChange` gets all three.
 */
import { useState } from 'react';
import { t } from '../../adapters/strings.ts';
import type { SplitPaneLimit, WorkspaceLayoutProps, WorkspaceLayoutSizes } from '../../types.ts';
import { cx } from '../../lib/cx.ts';
import { SplitPane } from '../../SplitPane/SplitPane.tsx';
import styles from './WorkspaceLayout.module.css';

// The agent column gets the room by default (A2.40, UI-SPEC § 9.1: about 440 px beside a 240 px side bar at 1440 px),
// and the editor most of its column over the bottom panel.
const DEFAULT_WORKSPACE_SIZES: WorkspaceLayoutSizes = { sidebar: 20, center: 58, editor: 74 };

/** The side bar's least width: a rem length in WorkspaceLayout.module.css, so it grows with the text size. */
const SIDEBAR_MIN: SplitPaneLimit = '--_sidebar-min';

export function WorkspaceLayout({
  label,
  sidebar = null,
  editor,
  panel = null,
  assistant = null,
  statusBar,
  sizes: controlled,
  defaultSizes,
  onSizesChange,
}: WorkspaceLayoutProps) {
  const [own, setOwn] = useState<WorkspaceLayoutSizes>(() => ({ ...DEFAULT_WORKSPACE_SIZES, ...defaultSizes }));
  const sizes: WorkspaceLayoutSizes = { ...own, ...controlled };
  const change = (key: keyof WorkspaceLayoutSizes) => (size: number) => {
    const next = { ...sizes, [key]: size };
    setOwn(next);
    onSizesChange?.(next);
  };

  const column = (
    <SplitPane
      label={t('ui.codeWorkspace.layout.panel')}
      orientation="vertical"
      primary={<div className={styles['pane']}>{editor}</div>}
      secondary={panel === null ? null : <div className={styles['pane']}>{panel}</div>}
      size={sizes.editor}
      onSizeChange={change('editor')}
      min="20%"
      max="85%"
    />
  );
  const main = (
    <SplitPane
      label={t('ui.codeWorkspace.layout.assistant')}
      primary={column}
      secondary={assistant === null ? null : <div className={styles['pane']}>{assistant}</div>}
      size={sizes.center}
      onSizeChange={change('center')}
      min="35%"
      max="80%"
    />
  );
  return (
    <section className={styles['workspace-layout']} aria-label={label} data-ui="workspace-layout">
      <div className={styles['body']}>
        <SplitPane
          label={t('ui.codeWorkspace.layout.sidebar')}
          primary={sidebar === null ? main : <div className={cx(styles['pane'], styles['sidebar'])}>{sidebar}</div>}
          secondary={sidebar === null ? null : main}
          size={sizes.sidebar}
          onSizeChange={change('sidebar')}
          min={SIDEBAR_MIN}
          max="45%"
          collapsible
        />
      </div>
      {statusBar === undefined ? null : <div className={styles['foot']}>{statusBar}</div>}
    </section>
  );
}
