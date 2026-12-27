/**
 * The English the app starts with: the shell's and the library's catalogs, the chat's (the default tab), every
 * service's (auth, billing, privacy, …), and what each tab's manifest shows before the tab loads (its palette
 * commands, settings section titles, notification kinds: `<id>.manifest.ts`). Each tab's own catalog (`<id>.ts`)
 * loads with the tab instead: its manifest's `copy` (src/app/features/manifest.ts) registers it
 * (src/copy/index.ts › registerCopy), so the start-up bundle carries no tab's page copy.
 *
 * ./index.ts composes the complete catalog (its type is every key, `CopyKey`; tests, the pseudo-locale and
 * `check:locales` read it). A new tab's catalog goes there, never here (`pnpm new:feature` does it).
 */
import { agentsManifestCopy } from './agents.manifest.ts';
import { billing } from './billing.ts';
import { chat } from './chat.ts';
import { chatSurface } from './chatSurface.ts';
import { commands } from './commands.ts';
import { codeManifestCopy } from './code.manifest.ts';
import { errors } from './errors.ts';
import { exporting } from './exporting.ts';
import { gallery } from './gallery.ts';
import { help } from './help.ts';
import { integrationsManifestCopy } from './integrations.manifest.ts';
import { labManifestCopy } from './lab.manifest.ts';
import { lifecycle } from './lifecycle.ts';
import { localMode } from './local-mode.ts';
import { appLink } from './app-link.ts';
import { markdown } from './markdown.ts';
import { mcpConnections } from './mcpConnections.ts';
import { memory } from './memory.ts';
import { messageCalls } from './messageCalls.ts';
import { media } from './media.ts';
import { moderation } from './moderation.ts';
import { native } from './native.ts';
import { onboarding } from './onboarding.ts';
import { personalize } from './personalize.ts';
import { platform } from './platform.ts';
import { plugins } from './plugins.ts';
import { approvalsManifestCopy } from './approvals.manifest.ts';
import { attentionManifestCopy } from './attention.manifest.ts';
import { aiAccountsManifestCopy } from './aiAccounts.manifest.ts';
import { spendManifestCopy } from './spend.manifest.ts';
import { reach } from './reach.ts';
import { settings } from './settings.ts';
import { sharing } from './sharing.ts';
import { shell } from './shell.ts';
import { states } from './states.ts';
import { ui } from './ui.ts';
import { vocab } from './vocab.ts';
import { workbench } from './workbench.ts';
import { databaseChange } from './databaseChange.ts';

export const enCore = {
  chat,
  chatSurface,
  errors,
  gallery,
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
  vocab,
  // What tabs' manifests show before the tab loads (the rest of each namespace loads with the tab).
  agents: agentsManifestCopy,
  code: codeManifestCopy,
  integrations: integrationsManifestCopy,
  lab: labManifestCopy,
  approvals: approvalsManifestCopy,
  attention: attentionManifestCopy,
  aiAccounts: aiAccountsManifestCopy,
  spend: spendManifestCopy,
  memory,
  messageCalls,
  databaseChange,
} as const;
