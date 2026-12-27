/**
 * The Code tab's built-in panels as registry entries (./registry.ts): the side bar's Files, Search, Changes and
 * Checkpoints, and the bottom panel's Terminal, Tests, Problems and Output. Orders are in tens so a lane's panel can
 * slot between. The views themselves stay in ../views; the layout hands these lists to the slots that render them.
 */
import { formatCount, pluralForm } from '../../../app/shell/index.ts';
import { OutputView, ProblemsPanel, TerminalView, TestsView } from '../views/BottomPanel.tsx';
import { ExplorerView } from '../views/explorer/ExplorerView.tsx';
import { ChangesView, CheckpointsView, SearchView } from '../views/SidebarViews.tsx';
import type { CodePanel } from './registry.ts';

/** The built-in side-bar panels (registry entries; order in tens so a lane can slot between). */
export const SIDEBAR_PANELS: readonly CodePanel[] = [
  {
    id: 'files',
    slot: 'sidebar',
    order: 10,
    icon: 'folder',
    label: (t) => t('code.sidebar.files'),
    Panel: ExplorerView,
  },
  {
    id: 'search',
    slot: 'sidebar',
    order: 20,
    icon: 'search',
    label: (t) => t('code.sidebar.search'),
    Panel: SearchView,
  },
  {
    id: 'changes',
    slot: 'sidebar',
    order: 30,
    icon: 'branch',
    label: (t) => t('code.sidebar.changes'),
    available: ({ switches }) => switches.git,
    Panel: ChangesView,
  },
  {
    id: 'checkpoints',
    slot: 'sidebar',
    order: 40,
    icon: 'checkpoint',
    label: (t) => t('code.sidebar.checkpoints'),
    Panel: CheckpointsView,
  },
];

/** The built-in bottom panels (registry entries; order in tens so a lane can slot between). */
export const BOTTOM_PANELS: readonly CodePanel[] = [
  {
    id: 'terminal',
    slot: 'bottom',
    order: 10,
    icon: 'terminal',
    label: (t) => t('code.panel.terminal'),
    available: ({ switches }) => switches.terminal,
    Panel: TerminalView,
    // Its scrollback lives in the view and output keeps arriving: it stays live while hidden (the only panel that does).
    keepMounted: true,
  },
  {
    id: 'tests',
    slot: 'bottom',
    order: 20,
    icon: 'test',
    label: (t) => t('code.panel.tests'),
    available: ({ switches }) => switches.tests,
    badge: ({ tests }, t) => {
      const failed = tests.run?.summary.failed ?? 0;
      return {
        count: failed,
        description: t(`code.panel.failureCount.${pluralForm(failed)}`, { count: formatCount(failed) }),
      };
    },
    Panel: TestsView,
  },
  {
    id: 'problems',
    slot: 'bottom',
    order: 30,
    icon: 'warning',
    label: (t) => t('code.panel.problems'),
    available: ({ switches }) => switches.languageServer,
    badge: ({ problems }, t) => {
      const count = problems.diagnostics.length;
      return {
        count,
        description: t(`code.panel.problemCount.${pluralForm(count)}`, { count: formatCount(count) }),
      };
    },
    Panel: ProblemsPanel,
  },
  {
    id: 'output',
    slot: 'bottom',
    order: 40,
    icon: 'document',
    label: (t) => t('code.panel.output'),
    available: ({ switches }) => switches.tests,
    Panel: OutputView,
  },
];
