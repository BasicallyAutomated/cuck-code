/**
 * The Code tab's panel registry: what the side bar, the bottom panel and the agent column show. The three flat files
 * (views/SidebarViews.tsx, views/BottomPanel.tsx, views/AgentPanel.tsx) render their slot from it, built-ins and
 * lane panels alike, so a lane adds a panel file in its own folder plus ONE line in ./lanes.ts and never edits them.
 *
 *  - `sidebar` and `bottom` panels are tabs: a label, an icon, an optional badge, the panel;
 *  - `agent` panels are sections above the agent's transcript (the crew bar, a plan's progress).
 *
 * Order: built-ins use multiples of 10 (files 10, search 20, …); a lane picks a number between to place its tab.
 */
import { createElement, Suspense, type ComponentType } from 'react';
import type { CopyText, useCopy } from '../../../copy/index.ts';
import { Spinner, type IconName, type PanelTabSpec } from '@cuckcode/ui';
import type { WorkspaceValue } from '../state/workspace.ts';
import * as lanes from './lanes.ts';

export type CodePanelSlot = 'sidebar' | 'bottom' | 'agent';

type Translate = ReturnType<typeof useCopy>;

export interface CodePanelBadge {
  readonly count: number;
  /** What the count is ("3 problems"), for assistive technology. */
  readonly description: CopyText;
}

export interface CodePanel {
  /** Stable: the tab's value (`?panel=` and the remembered tab use it). */
  readonly id: string;
  readonly slot: CodePanelSlot;
  readonly order: number;
  readonly icon: IconName;
  readonly label: (t: Translate) => CopyText;
  /** Whether it shows (its switch, its capability). Default: always. */
  readonly available?: (workspace: WorkspaceValue) => boolean;
  /** A count after the tab's label (failures, problems); null or 0 draws none. */
  readonly badge?: (workspace: WorkspaceValue, t: Translate) => CodePanelBadge | null;
  /**
   * The panel. A side-bar or bottom tab may be `lazy(() => import(…))`, so a tab opened only now and then is its own
   * chunk, out of the Code tab's load: `panelTabs` renders each one inside a Suspense boundary.
   */
  readonly Panel: ComponentType;
  /**
   * Stays live once opened while its tab is hidden (the terminal keeps receiving output). Default: once opened, a
   * hidden panel is kept paused in a React Activity (its typed text and scroll survive; it neither polls nor renders
   * from a store) and resumes, refetching what is stale, when shown again.
   */
  readonly keepMounted?: boolean;
}

/** Whatever ./lanes.ts exports, read as unknown values: a line there is checked here, not trusted by its type. */
const laneExports: Readonly<Record<string, unknown>> = lanes;

/** The lanes' panels (./lanes.ts), whatever their slot. */
export const LANE_PANELS: readonly CodePanel[] = Object.values(laneExports).filter(
  (value): value is CodePanel => typeof value === 'object' && value !== null && 'slot' in value && 'Panel' in value,
);

/** A slot's panels, built-ins and lanes', available ones only, in order. */
export function panelsFor(
  slot: CodePanelSlot,
  builtins: readonly CodePanel[],
  workspace: WorkspaceValue,
  extra: readonly CodePanel[] = LANE_PANELS,
): CodePanel[] {
  return [...builtins, ...extra]
    .filter((panel) => panel.slot === slot && (panel.available?.(workspace) ?? true))
    .sort((a, b) => a.order - b.order);
}

/** A slot's panels as PanelTabs specs. */
export function panelTabs(
  slot: Exclude<CodePanelSlot, 'agent'>,
  builtins: readonly CodePanel[],
  workspace: WorkspaceValue,
  t: Translate,
  extra?: readonly CodePanel[],
): PanelTabSpec<string>[] {
  return panelsFor(slot, builtins, workspace, extra).map((panel) => {
    const badge = panel.badge?.(workspace, t) ?? null;
    const label = panel.label(t);
    return {
      value: panel.id,
      label,
      icon: panel.icon,
      ...(badge === null ? {} : { count: badge.count, countDescription: badge.description }),
      ...(panel.keepMounted === true ? { keepMounted: true } : {}),
      panel: createElement(Suspense, { fallback: createElement(Spinner, { label }) }, createElement(panel.Panel)),
    };
  });
}
