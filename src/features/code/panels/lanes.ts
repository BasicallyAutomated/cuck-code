/**
 * The Code tab's lane panels, one line each: `export { panel as <name> } from '../<folder>/panel.tsx';` (a lane's own
 * folder under src/features/code). A lane adds its line at the `@gen:code-panels` anchor and edits nothing else;
 * ./registry.ts reads this module whole. Until a lane adds one, there are none.
 */
export { panel as crewBar } from '../views/crew/panel.tsx';
export { panel as planPanel } from '../views/plan/panel.tsx';
export { panel as knowledgePanel } from '../views/knowledge/panel.tsx';
export { panel as lanes } from '../views/lanes/panel.ts';
export { panel as blame } from '../views/git/panel.ts';
export { panel as previews, phonePanel as previewsPhone } from '../views/preview/panel.tsx';
export { panel as secrets } from '../views/secrets/panel.tsx';
export { panel as backups } from '../views/backups/panel.tsx';
export { panel as incidents } from '../views/incidents/panel.tsx';
export { panel as review } from '../views/review/panel.ts';
export { panel as timeline } from '../views/timeline/panel.ts';
export { panel as runs, phonePanel as runsPhone } from '../views/topology/panel.ts';
export { panel as workflows } from '../views/workflows/panel.tsx';
export { panel as automations } from './automations/panel.tsx';
export { panel as donePanel } from './done/panel.tsx';
export { panel as projectDocumentsPanel } from './documents/panel.tsx';
export { panel as extensions } from '../views/extensions/panel.tsx';
export { panel as forks } from '../views/forks/panel.tsx';
export { panel as starters } from '../views/starters/panel.tsx';
export { panel as supervisorPanel } from './supervisor/panel.tsx';
export { panel as sshTargets } from '../views/ssh-targets/panel.tsx';
export { panel as onlineRepos } from '../views/online-repos/panel.tsx';
export { panel as network, phonePanel as networkPhone } from '../views/network/panel.tsx';
export { panel as progressBoard } from '../views/progress/panel.ts';
export { panel as sharedFiles } from '../views/co-edit/panel.tsx';
export { panel as room } from '../views/room/panel.tsx';
export { panel as dataTrail, phonePanel as dataTrailPhone } from '../views/network-trail/panel.tsx';
export { panel as checkBudget } from '../views/check-budget/panel.ts';
export { panel as projectFolders } from '../views/project-folders/panel.tsx';
export { panel as mcpServers } from '../views/mcp-servers/panel.tsx';
export { panel as bestOfN } from '../views/best-of-n/panel.ts';
export { panel as members, phonePanel as membersPhone } from '../views/members/panel.tsx';
export { panel as testsFirst } from '../views/tests-first/panel.ts';
export { panel as schedules } from '../views/schedules/panel.tsx';
export { panel as shadow } from '../views/shadow/panel.tsx';
export { panel as dependencyWatch } from '../views/dependency-watch/panel.tsx';
export { panel as claudeTransfer } from '../views/claude-transfer/panel.tsx';
export { panel as worktrees } from '../views/worktrees/panel.tsx';
export { panel as acceptance } from '../views/acceptance/panel.ts';
export { panel as resources } from '../views/resources/panel.tsx';
// @gen:code-panels
