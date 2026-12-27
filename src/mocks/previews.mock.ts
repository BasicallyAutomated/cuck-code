/**
 * Stub data for previews and published builds: ALL of their mock data lives here, keyed by endpoint id (the `?mock=`
 * grammar picks a variant). The populated project has a live preview on port 5173 (running, signed-in viewers), and
 * one published page with three versions (the second is current: a rollback), a password share and a game server.
 * Timestamps are fixed relative to MOCK_EPOCH_MS, so every run is reproducible.
 */
import type {
  BuildCheck,
  BuildComparison,
  ChoiceSet,
  LivePreview,
  PreviewOpen,
  PreviewShare,
  PreviewsData,
  PublishedPage,
} from '../api/contract/index.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';
import { apiError } from './errors.ts';
import type { MockMutationVariants, MockVariants } from './types.ts';

const MINUTE_MS = 60_000;
const at = (minutesAgo: number): string => new Date(MOCK_EPOCH_MS - minutesAgo * MINUTE_MS).toISOString();

export const MOCK_PREVIEW_PROJECT = 'proj-previews-demo';
export const MOCK_PAGE_ID = '0b9e6f3a-4c1d-4e8a-9f2b-7d5c3a1e9b04';
/** Who the mock publishes as. */
export const MOCK_PREVIEW_USER = 'user-ada';
const USER = MOCK_PREVIEW_USER;

/** A share's link, as the mock server spells it. */
export const mockShareLink = (kind: 'live' | 'page', id: string): string =>
  kind === 'page' ? `https://hub.example/p/${id}/` : `https://hub.example/pv/${id}/`;

const privateShare = (link: string): PreviewShare => ({ mode: 'private', people: [], hasPassword: false, link });

export const MOCK_LIVE: LivePreview = {
  projectId: MOCK_PREVIEW_PROJECT,
  port: 5173,
  command: ['npm', 'run', 'dev', '--', '--host', '127.0.0.1'],
  state: 'running',
  share: privateShare(`https://hub.example/pv/${MOCK_PREVIEW_PROJECT}/`),
  lastActivityAt: at(2),
};

export const MOCK_PAGE: PublishedPage = {
  id: MOCK_PAGE_ID,
  projectId: MOCK_PREVIEW_PROJECT,
  name: 'Harbor Run',
  currentVersion: 2,
  versions: [
    { version: 3, createdAt: at(20), createdBy: USER, bytes: 4_812_330, files: 41, note: 'New level', verdict: 'page' },
    { version: 2, createdAt: at(180), createdBy: USER, bytes: 4_655_102, files: 39, note: null, verdict: 'page' },
    {
      version: 1,
      createdAt: at(2_000),
      createdBy: USER,
      bytes: 3_901_884,
      files: 33,
      note: 'First build',
      verdict: 'page',
    },
  ],
  share: { mode: 'password', people: [], hasPassword: true, link: `https://hub.example/p/${MOCK_PAGE_ID}/` },
  multiplayer: { command: ['node', 'server.js'], port: 9100, maxPlayers: 8, timeLimitSeconds: 1_800 },
  multiplayerState: {
    running: true,
    players: 3,
    startedAt: at(6),
    lastEnd: 'last-leave',
    maxPlayers: 8,
    timeLimitSeconds: 1_800,
  },
};

export const MOCK_CHECK: BuildCheck = {
  dir: 'dist',
  verdict: 'page',
  findings: [{ code: 'local-storage', severity: 'notes', file: 'assets/index.js', line: 412 }],
  files: 41,
  bytes: 4_812_330,
  scanned: 3,
  skipped: 0,
};

export const MOCK_CHOICE_ID = '5d1c8e72-3b0a-4f6e-8a49-1e7b2c9d4f30';
export const MOCK_CHOICE: ChoiceSet = {
  id: MOCK_CHOICE_ID,
  projectId: MOCK_PREVIEW_PROJECT,
  sessionId: '7a3f1c52-9e4b-4d08-b6a1-2c5e8f0d3a97',
  question: 'Which harbor layout should the first level use?',
  options: [
    { id: 'o1', title: 'Long pier', description: 'One straight pier; fast to learn.', pageId: MOCK_PAGE_ID },
    { id: 'o2', title: 'Crossing docks', description: 'Two piers that cross; more routes.', pageId: null },
    { id: 'o3', title: 'Floating maze', description: null, pageId: null },
  ],
  status: 'open',
  pickedOptionId: null,
  pickedAt: null,
  createdAt: at(8),
  canPick: true,
};

const OPEN: PreviewOpen = { url: '/pv/demo/c/token/', expiresAt: at(-60) };

export function generatePreviews(): PreviewsData {
  return { live: MOCK_LIVE, pages: [MOCK_PAGE] };
}

export function createPreviewsMocks() {
  return {
    getPreviews: {
      populated: generatePreviews(),
      // A project with no preview set up and nothing published.
      empty: { live: null, pages: [] },
      error: apiError('unavailable', 'Previews are temporarily unavailable.', 'mock-req-get-previews', true),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<PreviewsData>,
    setLivePreview: {
      success: MOCK_LIVE,
      error: apiError('validation', 'A port is between 1024 and 65535.', 'mock-req-set-live-preview', false),
    } satisfies MockMutationVariants<LivePreview>,
    openFilesPreview: {
      success: OPEN,
      error: apiError('not_found', 'The project has no folder on this server.', 'mock-req-open-files-preview', false),
    } satisfies MockMutationVariants<PreviewOpen>,
    openLivePreview: {
      success: OPEN,
      error: apiError('unavailable', 'The sandbox could not start.', 'mock-req-open-live-preview', true),
    } satisfies MockMutationVariants<PreviewOpen>,
    stopLivePreview: {
      success: { ...MOCK_LIVE, state: 'stopped' },
      error: apiError('not_found', 'The project has no live preview.', 'mock-req-stop-live-preview', false),
    } satisfies MockMutationVariants<LivePreview>,
    restartLivePreview: {
      success: MOCK_LIVE,
      error: apiError('unavailable', 'The sandbox could not start.', 'mock-req-restart-live-preview', true),
    } satisfies MockMutationVariants<LivePreview>,
    checkBuild: {
      success: MOCK_CHECK,
      error: apiError('not_found', 'The folder dist does not exist.', 'mock-req-check-build', false),
    } satisfies MockMutationVariants<BuildCheck>,
    publishBuild: {
      success: MOCK_PAGE,
      error: apiError(
        'quota_exceeded',
        "This would take the app's project storage to 5368709121 bytes; the limit is 5368709120.",
        'mock-req-publish-build',
        false,
      ),
    } satisfies MockMutationVariants<PublishedPage>,
    setBuildVersion: {
      success: MOCK_PAGE,
      error: apiError('not_found', 'That version does not exist.', 'mock-req-set-build-version', false),
    } satisfies MockMutationVariants<PublishedPage>,
    compareBuilds: {
      populated: {
        from: 2,
        to: 3,
        added: ['assets/level-4.json'],
        removed: [],
        changed: ['assets/index.js', 'index.html'],
        unchanged: 38,
      },
      empty: { from: 2, to: 2, added: [], removed: [], changed: [], unchanged: 39 },
      error: apiError('not_found', 'That version does not exist.', 'mock-req-compare-builds', false),
      loading: { delayMs: 1_200 },
    } satisfies MockVariants<BuildComparison>,
    setPreviewShare: {
      success: MOCK_PAGE.share,
      error: apiError('validation', 'A password needs at least 8 characters.', 'mock-req-set-preview-share', false),
    } satisfies MockMutationVariants<PreviewShare>,
    setMultiplayer: {
      success: MOCK_PAGE,
      error: apiError('validation', 'A public page allows at most 8 players.', 'mock-req-set-multiplayer', false),
    } satisfies MockMutationVariants<PublishedPage>,
    openBuild: {
      success: { url: `/p/${MOCK_PAGE_ID}/c/token/`, expiresAt: at(-15) },
      error: apiError('forbidden', 'This page is private.', 'mock-req-open-build', false),
    } satisfies MockMutationVariants<PreviewOpen>,
    getChoices: {
      populated: MOCK_CHOICE,
      // Already answered: the pick is shown, nothing left to do.
      empty: { ...MOCK_CHOICE, status: 'picked', pickedOptionId: 'o2', pickedAt: at(1), canPick: false },
      error: apiError('not_found', 'The choice was not found.', 'mock-req-get-choices', false),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<ChoiceSet>,
    pickChoice: {
      success: { ...MOCK_CHOICE, status: 'picked', pickedOptionId: 'o2', pickedAt: at(0), canPick: false },
      error: apiError('forbidden', 'Only the person this session belongs to can pick.', 'mock-req-pick-choice', false),
    } satisfies MockMutationVariants<ChoiceSet>,
    // @gen:mock-variants
  };
}
