/**
 * The complete English catalog = one module per owner (parallel slices never edit the same file).
 * Keys are namespaced by module: t('chat.composer.placeholder').
 *
 * The app starts with ./core.ts (the shell, the library, the chat, the services, and what each tab's manifest
 * shows); each tab's own module below loads with the tab (its manifest's `copy`). This object is every key: its
 * type is `Catalog` (so `CopyKey` covers the tabs' keys too), and tests, the dev pseudo-locale and `check:locales`
 * read it. A tab whose manifest shows some of its strings at start-up has them in `<id>.manifest.ts` (in ./core.ts)
 * and the rest in `<id>.ts`: `mergeCatalog` puts the namespace back together here.
 */
import { mergeCatalog } from '../merge.ts';
import type { CatalogModule } from '../types.ts';
import { enCore } from './core.ts';
import { lab } from './lab.ts';
import { agents } from './agents.ts';
import { code } from './code.ts';
import { integrations } from './integrations.ts';
import { approvals } from './approvals.ts';
import { fleet } from './fleet.ts';
import { machines } from './machines.ts';
import { governance } from './governance.ts';
import { accounts } from './accounts.ts';
import { hubWelcome } from './hubWelcome.ts';
import { attention } from './attention.ts';
import { fleetPolicy } from './fleetPolicy.ts';
import { sshTargets } from './sshTargets.ts';
import { onlineRepos } from './onlineRepos.ts';
import { progress } from './progress.ts';
import { coEditing } from './coEditing.ts';
import { mergeChecks } from './mergeChecks.ts';
import { turnStatus } from './turnStatus.ts';
import { room } from './room.ts';
import { checkBudget } from './check-budget.ts';
import { bestOfN } from './bestOfN.ts';
import { projectFolders } from './projectFolders.ts';
import { mcpServers } from './mcpServers.ts';
import { credentials } from './credentials.ts';
import { projectMembers } from './projectMembers.ts';
import { worktrees } from './worktrees.ts';
import { acceptance } from './acceptance.ts';
import { codeReview } from './codeReview.ts';
import { spend } from './spend.ts';
import { spendParked } from './spend-parked.ts';
import { databases } from './databases.ts';
import { projectResources } from './projectResources.ts';
import { shared } from './shared.ts';
// @gen:copy-imports

export const en = {
  ...enCore,
  lab: mergeCatalog(enCore.lab, lab),
  agents: mergeCatalog(enCore.agents, agents),
  code: mergeCatalog(enCore.code, code),
  integrations: mergeCatalog(enCore.integrations, integrations),
  approvals: mergeCatalog(enCore.approvals, approvals),
  fleet,
  machines,
  governance,
  accounts,
  hubWelcome,
  attention: mergeCatalog(enCore.attention, attention),
  fleetPolicy,
  sshTargets,
  onlineRepos,
  progress,
  coEditing,
  mergeChecks,
  turnStatus,
  room,
  checkBudget,
  bestOfN,
  projectFolders,
  mcpServers,
  credentials,
  projectMembers,
  worktrees,
  acceptance,
  codeReview,
  spend: mergeCatalog(enCore.spend, spend),
  spendParked,
  databases,
  projectResources,
  shared,
  // @gen:copy-modules
} as const satisfies Readonly<Record<string, CatalogModule>>;

export type Catalog = typeof en;
