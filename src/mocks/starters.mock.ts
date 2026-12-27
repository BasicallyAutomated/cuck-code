/**
 * Stub data for the Starters gallery (A5.8): ALL of its mock data lives here, keyed by endpoint id. The populated
 * gallery is what a member of an organisation sees: their own starter, the organisation's, and the hub's three built-in
 * ones; one hub `automation` starter shows a kind nothing starts from yet. Timestamps are fixed relative to
 * MOCK_EPOCH_MS.
 */
import type { CodeStarterGallery, CodeStarterStarted, CodeStarterSummary } from '../api/contract/index.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';
import { apiError } from './errors.ts';
import type { MockMutationVariants, MockVariants } from './types.ts';

/** The instructions file a project starter writes (server/features/starters/types.ts INSTRUCTIONS_PATH). */
export const MOCK_INSTRUCTIONS_PATH = 'AGENTS.md';

const at = (daysAgo: number): string => new Date(MOCK_EPOCH_MS - daysAgo * 86_400_000).toISOString();

const starter = (entry: Omit<CodeStarterSummary, 'updatedAt'> & { readonly days: number }): CodeStarterSummary => {
  const { days, ...rest } = entry;
  return { ...rest, updatedAt: at(days) };
};

const MY_CLI = starter({
  id: 'starter-my-cli',
  level: 'personal',
  kind: 'project',
  title: 'My command-line tool',
  description: 'A small Node tool with its tests, the way I like them.',
  tags: ['node', 'cli'],
  paths: ['package.json', 'src/main.ts', 'test/main.test.ts'],
  hasInstructions: true,
  builtIn: false,
  days: 3,
});

export const MOCK_STARTERS: readonly CodeStarterSummary[] = [
  MY_CLI,
  starter({
    id: 'starter-acme-service',
    level: 'org',
    kind: 'project',
    title: 'Acme service',
    description: 'Our service layout: the health check, the logging and the deploy file.',
    tags: ['service'],
    paths: ['package.json', 'src/server.ts', 'deploy.yaml'],
    hasInstructions: true,
    builtIn: false,
    days: 12,
  }),
  starter({
    id: 'hub-game-server',
    level: 'hub',
    kind: 'project',
    title: 'Game server',
    description: 'A WebSocket game server with rooms, a tick loop and a test client.',
    tags: ['game', 'websocket'],
    paths: ['package.json', 'src/server.ts', 'src/rooms.ts', 'test/rooms.test.ts'],
    hasInstructions: true,
    builtIn: true,
    days: 30,
  }),
  starter({
    id: 'hub-plugin',
    level: 'hub',
    kind: 'project',
    title: 'Plugin',
    description: 'A plugin with its manifest, one command and its test.',
    tags: ['plugin'],
    paths: ['package.json', 'plugin.json', 'src/index.ts', 'test/index.test.ts'],
    hasInstructions: true,
    builtIn: true,
    days: 30,
  }),
  starter({
    id: 'hub-web-app',
    level: 'hub',
    kind: 'project',
    title: 'Web app',
    description: 'A Vite and React web app with a page, a component and its test.',
    tags: ['web', 'react'],
    paths: ['package.json', 'index.html', 'src/main.tsx', 'src/App.tsx', 'test/App.test.tsx'],
    hasInstructions: true,
    builtIn: true,
    days: 30,
  }),
  starter({
    id: 'hub-nightly-check',
    level: 'hub',
    kind: 'automation',
    title: 'Nightly check',
    description: 'Runs the tests every night and tells you when they turn red.',
    tags: ['automation'],
    paths: ['automation.json'],
    hasInstructions: false,
    builtIn: false,
    days: 8,
  }),
];

export function createStartersMocks() {
  return {
    listCodeStarters: {
      populated: { starters: MOCK_STARTERS, canPublish: { hub: false, org: true, personal: true } },
      empty: { starters: [], canPublish: { hub: false, org: false, personal: true } },
      error: apiError('unavailable', 'Starters are temporarily unavailable.', 'mock-req-starters', true),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<CodeStarterGallery>,
    publishCodeStarter: {
      success: { ...MY_CLI, id: 'starter-new' },
      error: apiError('forbidden', 'Missing the projects.manage permission.', 'mock-req-publish-starter', false),
    } satisfies MockMutationVariants<CodeStarterSummary>,
    startFromCodeStarter: {
      success: { projectId: 'proj-from-starter', files: ['package.json', 'src/main.ts', 'AGENTS.md'] },
      error: apiError('not_found', 'The starter does not exist.', 'mock-req-start-starter', false),
    } satisfies MockMutationVariants<CodeStarterStarted>,
    // @gen:mock-variants
  };
}
