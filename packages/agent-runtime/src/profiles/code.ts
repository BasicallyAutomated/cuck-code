/** The Code tab's session: the IDE, its sandbox attached, every coding tool folder. */
import type { SurfaceProfile } from './types.ts';

export const CODE_PROFILE: SurfaceProfile = {
  name: 'code',
  toolFolders: [
    'files',
    'lsp',
    'shell',
    'web',
    'todo',
    'ask',
    'images',
    'notebooks',
    'installs',
    'written',
    'sessions',
    'git',
    'lanes',
    'tests',
    'agents',
    'planning',
    'memory',
    'machines',
    'fleet',
    // A2b.16 and A4g.9: offered only when the host attached their ports (CHECK_BUDGET, CO_EDIT).
    'checks',
    'co-edit',
    // Devices D8: offered only when the host attached WORKTREES.
    'worktrees',
  ],
  layout: 'ide',
  sandbox: 'attached',
  defaultMode: 'ask',
  // A runaway guard, not a work budget (2026-11-26: a 13-step plan needed ~215 steps): in-turn compaction keeps a long
  // turn inside its window, and the supervisor's progress check and the spend limits catch a loop long before this.
  maxStepsPerTurn: 1000,
  historyTurns: 50,
};
