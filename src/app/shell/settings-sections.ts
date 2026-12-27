/**
 * Settings sections the shell contributes for its own capabilities (config/capabilities.ts), in the same shape as a
 * feature's manifest `settingsSections`: each names its group, and the settings dialog shows it there among the
 * features' sections by `order`. A switched-off capability contributes nothing. The ones that run this machine (its
 * network, its link to a hub, its workers, swarm and local folders, its updates) and governance are this app's admins'
 * (`shown: adminsOnly`, 2026-12-04, decision 4).
 */
import { CAPABILITIES } from '../../../config/capabilities.ts';
import { localModeRequested } from '../code/switches.ts';
import { loadCopy } from '../../copy/index.ts';
import { accountsCopyPart, governanceCopyPart } from '../../copy/en/parts.ts';
import type { FeatureSettingsSection } from '../features/manifest.ts';
import type { Platform } from '../../platform/types.ts';
import type { AccountAccess } from './account/account-access-types.ts';
import { adminsOnly } from './account/admins-only.ts';

/** The governance sections' catalog (a service part, src/copy/en/parts.ts): loaded once, with the first of them. */
const governanceCopy = governanceCopyPart;
/** The accounts sections' catalog (a service part too). */
const accountsCopy = accountsCopyPart;

export const SHELL_SETTINGS_SECTIONS: readonly FeatureSettingsSection[] = [
  // Claude Code connections (src/app/mcp-connections): links from an MCP client to this app (the kept `mcp` module;
  // was the Developers tab's section until L.11).
  {
    id: 'mcp-connections',
    titleKey: 'mcpConnections.settingsTitle',
    group: 'connections',
    order: 20,
    keywords: ['settings.search.terms.mcpConnections.clients', 'settings.search.terms.mcpConnections.writes'],
    load: () => import('../mcp-connections/ConnectionsSection.tsx'),
  },
  // Governance for the one person (src/app/governance; 2026-11-17: keep the AI policy, blocks, safety scans,
  // costs and the tier report as app settings): was the admin console's until L.11. Its catalog loads with it.
  {
    id: 'governance',
    titleKey: 'shell.governance.title',
    group: 'privacy',
    order: 30,
    keywords: [
      'settings.search.terms.governance.safety',
      'settings.search.terms.governance.costs',
      'settings.search.terms.governance.tiers',
      'settings.search.terms.governance.policy',
      'settings.search.terms.governance.webSearch',
    ],
    shown: adminsOnly,
    load: () => loadCopy(governanceCopy).then(() => import('../governance/GovernanceSection.tsx')),
  },
  {
    id: 'capability-gaps',
    titleKey: 'shell.governance.missingTools',
    group: 'advanced',
    order: 10,
    keywords: ['settings.search.terms.capabilityGaps'],
    load: () => loadCopy(governanceCopy).then(() => import('../governance/CapabilityGapsSection.tsx')),
  },
  ...(CAPABILITIES.i18n.languagePicker
    ? [
        {
          id: 'shell-language',
          titleKey: 'platform.language.title',
          group: 'appearance',
          order: 30,
          keywords: ['platform.language.label'],
          load: () => import('../i18n/LanguageSection.tsx'),
        } as const,
      ]
    : []),
  // Accounts (phase 2f, src/app/accounts; capability `code.localMode`): the people of this app for its admins, the
  // organization this device acts in for whoever runs it (and the admins, who also make new ones), and everyone's own
  // sign-in methods (their password and their AutoHUB links, phase 4a; the id and title key are those of "Your
  // password", which it grew from). Each is offered only to whom it is for (`shown`: ./account/account-access.ts); the
  // engine checks every request anyway. Between Notifications and About (tests/unit/settings/settings-groups.test.ts).
  ...(CAPABILITIES.code.enabled && CAPABILITIES.code.localMode
    ? [
        {
          id: 'shell-people',
          titleKey: 'shell.accounts.people',
          group: 'general',
          order: 50,
          keywords: [
            'settings.search.terms.accounts.addPerson',
            'settings.search.terms.accounts.admins',
            'settings.search.terms.accounts.resetPassword',
          ],
          shown: (access: AccountAccess) => access.appAdmin,
          load: () => loadCopy(accountsCopy).then(() => import('../accounts/PeopleSection.tsx')),
        } as const,
        {
          id: 'shell-organization',
          titleKey: 'shell.accounts.organization',
          group: 'general',
          order: 51,
          keywords: ['settings.search.terms.accounts.members', 'settings.search.terms.accounts.newOrganization'],
          shown: (access: AccountAccess) => access.appAdmin || access.manages !== null,
          load: () => loadCopy(accountsCopy).then(() => import('../accounts/OrganizationSection.tsx')),
        } as const,
        {
          id: 'shell-password',
          titleKey: 'shell.accounts.password',
          group: 'general',
          order: 52,
          keywords: ['settings.search.terms.accounts.changePassword', 'settings.search.terms.accounts.autohub'],
          shown: (access: AccountAccess) => access.signedIn,
          load: () => loadCopy(accountsCopy).then(() => import('../accounts/SignInSection.tsx')),
        } as const,
      ]
    : []),
  ...(CAPABILITIES.billing.enabled
    ? [
        {
          id: 'billing-plan',
          titleKey: 'billing.settings.plan.title',
          group: 'general',
          order: 40,
          load: () => import('../billing/PlanSection.tsx'),
        } as const,
        {
          id: 'billing-account',
          titleKey: 'billing.settings.billing.title',
          group: 'general',
          order: 41,
          load: () => import('../billing/BillingSection.tsx'),
        } as const,
      ]
    : []),
  // Help and feedback (src/app/help): the help center, What's new, feedback and support, wherever settings open.
  ...(CAPABILITIES.help.center || CAPABILITIES.help.whatsNew || CAPABILITIES.help.feedback
    ? [
        {
          id: 'shell-help',
          titleKey: 'help.settings.title',
          group: 'general',
          order: 80,
          keywords: ['settings.search.terms.help.center', 'settings.search.terms.help.feedback'],
          load: () => import('../help/HelpSection.tsx'),
        } as const,
      ]
    : []),
  // The desktop app's own updates: offered only where the running platform has an updater (`Platform.updates`, which
  // the Tauri platform gives inside the desktop app on Windows, macOS and Linux). The page the desktop app serves on
  // the network is the same build opened in a browser: the web platform there, so no Updates section.
  ...(CAPABILITIES.lifecycle.autoUpdate
    ? [
        {
          id: 'shell-updates',
          titleKey: 'lifecycle.update.settings.title',
          group: 'general',
          order: 30,
          available: (platform: Platform) => platform.updates !== undefined,
          shown: adminsOnly,
          load: () => import('../lifecycle/updates/UpdatesSection.tsx'),
        } as const,
      ]
    : []),
  // Trust and safety (src/app/moderation): the people the user blocked, and their reports.
  ...(CAPABILITIES.moderation.blockMute
    ? [
        {
          id: 'moderation-blocked',
          titleKey: 'moderation.settings.blocked.title',
          group: 'privacy',
          order: 40,
          load: () => import('../moderation/BlockedPeopleSection.tsx'),
        } as const,
      ]
    : []),
  ...(CAPABILITIES.moderation.report
    ? [
        {
          id: 'moderation-reports',
          titleKey: 'moderation.settings.reports.title',
          group: 'privacy',
          order: 41,
          load: () => import('../moderation/ReportsSection.tsx'),
        } as const,
      ]
    : []),
  // Desktop local mode (dev/e2e builds: `?localMode` too, for the native specs). What needs the desktop app is
  // offered only there (`available`); the LAN page and the web app read the same engine routes for the rest.
  ...(CAPABILITIES.code.enabled && (CAPABILITIES.code.localMode || (__DEV_SURFACES__ && localModeRequested()))
    ? [
        // Other computers working for this app over the network, through the worker gateway (L.18).
        {
          id: 'shell-local-workers',
          titleKey: 'localMode.workers.title',
          group: 'machines',
          order: 10,
          keywords: [
            'localMode.workers.switchLabel',
            'localMode.workers.fingerprintLabel',
            'localMode.workers.pairLabel',
          ],
          shown: adminsOnly,
          load: () => import('../code/local/WorkersSection.tsx'),
        } as const,
        // Where the window works: this computer, or a server running the app (src-tauri/src/remote.rs).
        {
          id: 'shell-local-server',
          titleKey: 'localMode.server.title',
          group: 'machines',
          order: 20,
          keywords: ['settings.search.terms.server'],
          available: (platform: Platform) => platform.localEngine?.server !== undefined,
          load: () => import('../code/local/ServerSection.tsx'),
        } as const,
        {
          id: 'shell-local-folders',
          titleKey: 'localMode.settings.title',
          group: 'machines',
          order: 30,
          keywords: ['settings.search.terms.folders.folder', 'settings.search.terms.folders.test'],
          available: (platform: Platform) => platform.localTools !== undefined,
          shown: adminsOnly,
          load: () => import('../code/local/LocalFoldersSection.tsx'),
        } as const,
        // This app linked to a hub (L.19): a one-time code, the link's state, what the hub can reach, unlink.
        {
          id: 'shell-app-link',
          titleKey: 'appLink.title',
          group: 'connections',
          order: 10,
          keywords: ['settings.search.terms.appLink.link', 'settings.search.terms.appLink.unlink'],
          shown: adminsOnly,
          load: () => import('../app-link/AppLinkSection.tsx'),
        } as const,
        // Other copies of the app on this network, paired to work together (L.23): machines working for this app,
        // so it sits with the workers (and keeps Connections to about three phone screens).
        {
          id: 'shell-local-swarm',
          titleKey: 'localMode.swarm.title',
          group: 'machines',
          order: 40,
          keywords: [
            'settings.search.terms.swarm.swarm',
            'settings.search.terms.swarm.pair',
            'localMode.swarm.makeCode',
          ],
          shown: adminsOnly,
          load: () => import('../code/local/SwarmSection.tsx'),
        } as const,
        // The same page, served on the person's own network (A1.20): its door on the desktop app, its password on
        // the served page itself.
        {
          id: 'shell-local-network',
          titleKey: 'localMode.network.title',
          group: 'connections',
          order: 50,
          keywords: ['localMode.network.switchLabel', 'settings.search.terms.network'],
          available: (platform: Platform) => platform.localEngine !== undefined || platform.lanPage !== undefined,
          shown: adminsOnly,
          load: () => import('../code/local/NetworkSection.tsx'),
        } as const,
      ]
    : []),
];
