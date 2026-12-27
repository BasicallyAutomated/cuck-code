/**
 * The Code tab's manifest: its route, its tab and its palette commands (go to file, run the tests, a new terminal),
 * each behind its switch in `CAPABILITIES.code` (config/capabilities.ts). With `code.enabled` off there is no tab
 * and no command (the route says the workspace is off, and makes no request). Enable, disable or reorder the tab in
 * config/features.ts; remove it with `pnpm feature:remove code` (the workspace's API and switches stay: the chat
 * timeline, local mode and the CLI use them).
 */
import { CAPABILITIES } from '../../../config/capabilities.ts';
import {
  defineFeature,
  type FeatureCommand,
  type FeaturePrefetch,
  type FeatureSearchSource,
  type FeatureSettingsSection,
} from '../../app/features/manifest.ts';
import { paths } from '../../app/route-paths.ts';
import { adminsOnly } from '../../app/shell/account/admins-only.ts';
import { codeActionSearch, CODE_PROJECT_PARAM, CODE_SESSION_PARAM } from './params.ts';
import { allCodeProjects, projectsQuery, scratchProjectsQuery } from './queries.ts';

const to = (action: Parameters<typeof codeActionSearch>[0]): string =>
  `${paths.route('code')}${codeActionSearch(action)}`;

const commands: readonly FeatureCommand[] = CAPABILITIES.code.enabled
  ? [
      {
        id: 'code.goToFile',
        titleKey: 'code.commands.goToFile',
        icon: 'search',
        keywordsKey: 'code.commands.goToFileKeywords',
        action: { kind: 'navigate', to: to('goto') },
      },
      ...(CAPABILITIES.code.tests
        ? [
            {
              id: 'code.runTests',
              titleKey: 'code.commands.runTests',
              icon: 'test',
              keywordsKey: 'code.commands.runTestsKeywords',
              action: { kind: 'navigate', to: to('tests') },
            } as const,
          ]
        : []),
      ...(CAPABILITIES.code.terminal
        ? [
            {
              id: 'code.newTerminal',
              titleKey: 'code.commands.newTerminal',
              icon: 'terminal',
              keywordsKey: 'code.commands.newTerminalKeywords',
              action: { kind: 'navigate', to: to('terminal') },
            } as const,
          ]
        : []),
    ]
  : [];

/** How many matching projects the palette lists (it looks through all of them). */
const PROJECTS_LISTED = 8;

const fold = (text: string): string =>
  text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLocaleLowerCase();

/** The palette finds projects by name and opens one (it found conversations only, overnight 2026-11-19). */
const search: readonly FeatureSearchSource[] = CAPABILITIES.code.enabled
  ? [
      {
        id: 'code.projects',
        titleKey: 'shell.palette.sources.projects',
        async search(query, signal, api) {
          const words = fold(query).split(/\s+/u).filter(Boolean);
          const page = await allCodeProjects(api, signal);
          return page.data
            .filter((project) => words.every((word) => fold(`${project.name} ${project.description}`).includes(word)))
            .slice(0, PROJECTS_LISTED)
            .map((project) => ({
              id: project.id,
              title: project.name,
              ...(project.branch === null ? {} : { hint: project.branch }),
              icon: 'routeCode',
              action: {
                kind: 'navigate',
                to: `${paths.route('code')}?${new URLSearchParams({ [CODE_PROJECT_PARAM]: project.id }).toString()}`,
              },
            }));
        },
      },
    ]
  : [];

/** Settings › Connections › MCP servers (A5.3): the registry of outside MCP servers and the organisation's allowlist. */
const settingsSections: readonly FeatureSettingsSection[] = [
  {
    id: 'code-mcp-servers',
    titleKey: 'code.settingsSections.mcpServers',
    group: 'connections',
    order: 30,
    keywords: [
      'settings.search.terms.mcpServers.add',
      'settings.search.terms.mcpServers.allowlists',
      'settings.search.terms.mcpServers.credentials',
    ],
    // This app's admins only (2026-12-04, decision 4).
    shown: adminsOnly,
    load: () => import('./views/mcp-servers/SettingsSection.tsx'),
  },
  {
    // Settings › Connections › Credentials (2026-11-24): values agents use by name and never see.
    id: 'code-credentials',
    titleKey: 'code.settingsSections.credentials',
    group: 'connections',
    order: 35,
    keywords: [
      'settings.search.terms.credentials.keys',
      'settings.search.terms.credentials.logins',
      'settings.search.terms.credentials.placeholders',
    ],
    load: () => import('./views/credentials/SettingsSection.tsx'),
  },
  {
    // Settings › Projects & data › Uploads and imports (2026-12-10): the size limits, changed here, live at once.
    id: 'code-upload-limits',
    titleKey: 'code.settingsSections.uploadLimits',
    group: 'data',
    order: 30,
    keywords: [
      'settings.search.terms.uploadLimits.size',
      'settings.search.terms.uploadLimits.import',
      'settings.search.terms.uploadLimits.quota',
    ],
    // This app's admins only: the limits are the server's.
    shown: adminsOnly,
    load: () => import('./views/upload-limits/SettingsSection.tsx'),
  },
];

/** The project picker's lists, the projects and the Scratch list: what the tab opens on. */
const prefetch: FeaturePrefetch = ({ queryClient, api }) =>
  Promise.all([queryClient.query(projectsQuery(api)), queryClient.query(scratchProjectsQuery(api))]);

export const feature = defineFeature({
  id: 'code',
  // Its catalog, the SSH targets panel's (src/copy/en/sshTargets.ts), the progress board's (src/copy/en/progress.ts),
  // the shared files panel's (src/copy/en/coEditing.ts), the room's (src/copy/en/room.ts), the check budget's
  // (src/copy/en/check-budget.ts), the project folder section's (src/copy/en/projectFolders.ts), Best-of-N's
  // (src/copy/en/bestOfN.ts), MCP servers' (src/copy/en/mcpServers.ts) and the Members panel's
  // (src/copy/en/projectMembers.ts), the Working trees panel's (src/copy/en/worktrees.ts), the acceptance panel's
  // (src/copy/en/acceptance.ts), the reviewer findings' (src/copy/en/codeReview.ts) and a session's spending-limit
  // banner's (src/copy/en/spend-parked.ts), the live status line's (src/copy/en/turnStatus.ts) and the Resources
  // panel's (src/copy/en/projectResources.ts) and the Online repositories' (src/copy/en/onlineRepos.ts), load with
  // its code.
  copy: () =>
    Promise.all([
      import('../../copy/en/code.ts'),
      import('../../copy/en/sshTargets.ts'),
      import('../../copy/en/onlineRepos.ts'),
      import('../../copy/en/progress.ts'),
      import('../../copy/en/coEditing.ts'),
      import('../../copy/en/room.ts'),
      import('../../copy/en/check-budget.ts'),
      import('../../copy/en/projectFolders.ts'),
      import('../../copy/en/bestOfN.ts'),
      import('../../copy/en/mcpServers.ts'),
      import('../../copy/en/projectMembers.ts'),
      import('../../copy/en/worktrees.ts'),
      import('../../copy/en/acceptance.ts'),
      import('../../copy/en/codeReview.ts'),
      import('../../copy/en/credentials.ts'),
      import('../../copy/en/spend-parked.ts'),
      import('../../copy/en/turnStatus.ts'),
      import('../../copy/en/projectResources.ts'),
    ]).then(
      ([
        code,
        ssh,
        online,
        progress,
        coEditing,
        room,
        checks,
        folders,
        bestOfN,
        mcp,
        members,
        trees,
        acceptance,
        review,
        creds,
        spendParked,
        turnStatus,
        resources,
      ]) => ({
        ...code,
        ...ssh,
        ...online,
        ...progress,
        ...coEditing,
        ...room,
        ...checks,
        ...folders,
        ...bestOfN,
        ...mcp,
        ...members,
        ...trees,
        ...acceptance,
        ...review,
        ...creds,
        ...spendParked,
        ...turnStatus,
        ...resources,
      }),
    ),
  routes: [{ id: 'code', titleKey: 'shell.routes.code', load: () => import('./route.tsx') }],
  ...(CAPABILITIES.code.enabled
    ? { nav: { icon: 'routeCode', titleKey: 'shell.routes.code', navPriority: 12 } as const }
    : {}),
  commands,
  search,
  ...(CAPABILITIES.code.enabled ? { prefetch, settingsSections } : {}),
  // The one chat (src/app/session-chat): the Chat tab draws its chats with this tab's projectless chat page.
  ...(CAPABILITIES.code.enabled
    ? {
        sessionChat: {
          load: () => import('./views/chats/SessionChat.tsx'),
          projectSessionPath: (projectId: string, sessionId: string) =>
            `${paths.route('code')}?${CODE_PROJECT_PARAM}=${encodeURIComponent(projectId)}&${CODE_SESSION_PARAM}=${encodeURIComponent(sessionId)}`,
        },
      }
    : {}),
});
