/**
 * Portuguese catalog (config/locales.ts: `pt`). One module per English module, same keys, translated; the dev-only
 * `gallery` module is not translated (UNTRANSLATED_MODULES). Standard naming style only: the `cuck` wording is
 * English's (A1.14). Loaded lazily (src/copy/catalogs.ts). Translator notes: docs/recipes/add-a-language.md.
 */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';
import { chat } from './chat.ts';
import { chatSurface } from './chatSurface.ts';
import { errors } from './errors.ts';
import { markdown } from './markdown.ts';
import { native } from './native.ts';
import { settings } from './settings.ts';
import { shell } from './shell.ts';
import { states } from './states.ts';
import { ui } from './ui.ts';
import { media } from './media.ts';
import { sharing } from './sharing.ts';
import { billing } from './billing.ts';
import { platform } from './platform.ts';
import { lifecycle } from './lifecycle.ts';
import { help } from './help.ts';
import { personalize } from './personalize.ts';
import { reach } from './reach.ts';
import { moderation } from './moderation.ts';
import { exporting } from './exporting.ts';
import { localMode } from './local-mode.ts';
import { onboarding } from './onboarding.ts';
import { appLink } from './app-link.ts';
import { mcpConnections } from './mcpConnections.ts';
import { plugins } from './plugins.ts';
import { workbench } from './workbench.ts';
import { commands } from './commands.ts';
import { agents } from './agents.ts';
import { code } from './code.ts';
import { integrations } from './integrations.ts';
import { lab } from './lab.ts';
import { approvals } from './approvals.ts';
import { vocab } from './vocab.ts';
import { aiAccounts } from './aiAccounts.ts';
import { memory } from './memory.ts';
import { messageCalls } from './messageCalls.ts';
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
import { room } from './room.ts';
import { checkBudget } from './check-budget.ts';
import { spend } from './spend.ts';
import { spendParked } from './spend-parked.ts';
import { turnStatus } from './turnStatus.ts';
import { bestOfN } from './bestOfN.ts';
import { projectFolders } from './projectFolders.ts';
import { mcpServers } from './mcpServers.ts';
import { credentials } from './credentials.ts';
import { projectMembers } from './projectMembers.ts';
import { worktrees } from './worktrees.ts';
import { acceptance } from './acceptance.ts';
import { codeReview } from './codeReview.ts';
import { databaseChange } from './databaseChange.ts';
import { databases } from './databases.ts';
import { projectResources } from './projectResources.ts';
import { shared } from './shared.ts';
// @gen:copy-imports

export const pt = {
  chat,
  chatSurface,
  errors,
  markdown,
  native,
  settings,
  shell,
  states,
  ui,
  media,
  sharing,
  billing,
  platform,
  lifecycle,
  help,
  personalize,
  reach,
  moderation,
  exporting,
  localMode,
  onboarding,
  appLink,
  mcpConnections,
  plugins,
  workbench,
  commands,
  agents,
  code,
  integrations,
  lab,
  approvals,
  vocab,
  aiAccounts,
  memory,
  messageCalls,
  fleet,
  machines,
  governance,
  accounts,
  hubWelcome,
  attention,
  fleetPolicy,
  sshTargets,
  onlineRepos,
  progress,
  coEditing,
  mergeChecks,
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
  spend,
  spendParked,
  turnStatus,
  databaseChange,
  databases,
  projectResources,
  shared,
  // @gen:copy-modules
} as const satisfies Translation<Catalog>;
