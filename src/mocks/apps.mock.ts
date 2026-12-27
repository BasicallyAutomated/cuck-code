/**
 * Stub data for the apps API: ALL of its mock data lives here — the apps a fresh backend hosts (the signed-in
 * person's own, two shared with them, one reachable only by its share link), their records and storage, the
 * errors the backend raises on its own, and the variant per endpoint (the `?mock=` grammar picks one). Timestamps
 * are fixed relative to MOCK_EPOCH_MS, so every run is reproducible. Text may contain `{appName}`.
 */
import type {
  App,
  AppDataRecord,
  AppDocument,
  AppList,
  AppProxyFetchResult,
  AppRecordList,
  AppStorage,
  AppSummary,
  AppVersionList,
  AskAppAssistantResult,
  ClearAppCollectionResult,
  DeleteAppRecordResult,
  DeleteAppResult,
} from '../api/contract/index.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';
import { apiError } from './errors.ts';
import { MOCK_ME, MOCK_PEOPLE } from './people.mock.ts';
import type { MockMutationVariants, MockVariants } from './types.ts';

const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;

const at = (msBefore: number): string => new Date(MOCK_EPOCH_MS - msBefore).toISOString();
const dayOf = (msBefore: number): string => at(msBefore).slice(0, 10);

/** An app as the mock server keeps it: the app, who may see it, its data. */
export interface SeedApp {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly document: AppDocument;
  readonly ownerId: string;
  readonly ownerName: string;
  /** Listed under "Shared with me" for the signed-in person (they may use it, not change it). */
  readonly sharedWithMe: boolean;
  /** Published: its share link's token. */
  readonly shareToken: string | null;
  readonly version: number;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly records: Readonly<Record<string, readonly AppDataRecord[]>>;
  readonly storage: Readonly<Record<string, string>>;
}

const [sam, alex] = MOCK_PEOPLE;

/** The share token of the app only its link reaches (tests open `?share=` with it). */
export const LINK_ONLY_SHARE_TOKEN = 'share-talk-picker';

const READING_LOG: AppDocument = {
  schemaVersion: 1,
  kind: 'blocks',
  collections: [
    {
      id: 'books',
      label: 'Books',
      fields: [
        { id: 'title', label: 'Title', type: 'text', required: true },
        { id: 'author', label: 'Author', type: 'text' },
        { id: 'pages', label: 'Pages', type: 'number' },
        { id: 'genre', label: 'Genre', type: 'choice', options: ['Fiction', 'History', 'Science', 'Design'] },
        { id: 'finished', label: 'Finished on', type: 'date' },
      ],
    },
  ],
  blocks: [
    { id: 'intro', type: 'text', text: 'Every book finished this year, and how the pages add up.', tone: 'muted' },
    {
      id: 'figures',
      type: 'grid',
      columns: 2,
      children: [
        { id: 'count', type: 'stat', label: 'Books', value: { kind: 'aggregate', collection: 'books', op: 'count' } },
        {
          id: 'pages-total',
          type: 'stat',
          label: 'Pages read',
          value: { kind: 'aggregate', collection: 'books', op: 'sum', field: 'pages' },
          format: { kind: 'number' },
        },
      ],
    },
    {
      id: 'by-genre',
      type: 'chart',
      chart: 'bar',
      title: 'Books by genre',
      collection: 'books',
      groupBy: 'genre',
      measure: { op: 'count' },
    },
    {
      id: 'add',
      type: 'form',
      title: 'Add a book',
      collection: 'books',
      fields: ['title', 'author', 'pages', 'genre', 'finished'],
      submitLabel: 'Add book',
    },
    {
      id: 'shelf',
      type: 'table',
      title: 'Shelf',
      collection: 'books',
      columns: ['title', 'author', 'genre', 'pages', 'finished'],
      allowDelete: true,
    },
  ],
};

const TRIP_BUDGET: AppDocument = {
  schemaVersion: 1,
  kind: 'blocks',
  variables: [
    { id: 'nights', label: 'Nights', type: 'number', initial: 4, min: 1, max: 60, step: 1 },
    {
      id: 'nightly',
      label: 'Hotel per night',
      type: 'number',
      initial: 140,
      min: 0,
      step: 10,
      format: { kind: 'currency', currency: 'USD' },
    },
    {
      id: 'travel',
      label: 'Getting there',
      type: 'choice',
      initial: 'train',
      options: [
        { id: 'train', label: 'Train', value: 180 },
        { id: 'flight', label: 'Flight', value: 420 },
        { id: 'drive', label: 'Drive', value: 90 },
      ],
    },
    { id: 'insurance', label: 'Travel insurance', type: 'toggle', initial: false },
  ],
  blocks: [
    { id: 'heading', type: 'heading', text: 'Plan the trip' },
    {
      id: 'inputs',
      type: 'card',
      children: [
        { id: 'in-nights', type: 'input', variable: 'nights' },
        { id: 'in-nightly', type: 'input', variable: 'nightly' },
        { id: 'in-travel', type: 'input', variable: 'travel' },
        { id: 'in-insurance', type: 'input', variable: 'insurance' },
      ],
    },
    {
      id: 'total',
      type: 'stat',
      label: 'Estimated total',
      value: { kind: 'expression', expression: 'nights * nightly + travel + insurance * 35' },
      format: { kind: 'currency', currency: 'USD' },
    },
    {
      id: 'reset',
      type: 'button',
      label: 'Start over',
      action: { kind: 'resetVariables' },
      tone: 'secondary',
    },
  ],
};

/** A code app (capability `apps.code`): a timer that keeps its count in its own storage. */
const FOCUS_TIMER: AppDocument = {
  schemaVersion: 1,
  kind: 'code',
  permissions: { storage: true, ai: false, fetchOrigins: [] },
  html: [
    '<main>',
    '  <h1>Focus timer</h1>',
    '  <p id="time" aria-live="polite">25:00</p>',
    '  <button id="start" type="button">Start</button>',
    '  <p>Sessions finished: <span id="done">0</span></p>',
    '</main>',
    '<script>',
    '  let left = 25 * 60;',
    '  let timer = null;',
    '  const show = () => {',
    "    const m = String(Math.floor(left / 60)).padStart(2, '0');",
    "    const s = String(left % 60).padStart(2, '0');",
    "    document.getElementById('time').textContent = m + ':' + s;",
    '  };',
    "  app.storage.get('done').then((value) => { document.getElementById('done').textContent = value ?? '0'; });",
    "  document.getElementById('start').addEventListener('click', () => {",
    '    if (timer) return;',
    '    timer = setInterval(async () => {',
    '      left -= 1;',
    '      show();',
    '      if (left > 0) return;',
    '      clearInterval(timer);',
    '      timer = null;',
    '      left = 25 * 60;',
    "      const done = Number((await app.storage.get('done')) ?? '0') + 1;",
    "      await app.storage.set('done', String(done));",
    "      document.getElementById('done').textContent = String(done);",
    '    }, 1000);',
    '  });',
    '</script>',
  ].join('\n'),
};

const PLANT_WATERING: AppDocument = {
  schemaVersion: 1,
  kind: 'blocks',
  collections: [
    {
      id: 'waterings',
      label: 'Waterings',
      fields: [
        { id: 'plant', label: 'Plant', type: 'choice', required: true, options: ['Fern', 'Fig', 'Snake plant'] },
        { id: 'on', label: 'Watered on', type: 'date', required: true },
        { id: 'who', label: 'Who', type: 'text' },
      ],
    },
  ],
  blocks: [
    { id: 'how', type: 'text', text: 'Log it when you water a plant, so nobody drowns the fern.' },
    {
      id: 'photo',
      type: 'image',
      src: 'https://images.example.com/office-plants.jpg',
      alt: 'The fern, the fig and the snake plant on the window sill',
    },
    // A 3D model block (CAPABILITIES.threeD.appsBlock): the mock's model proxy answers the generated lamp.
    {
      id: 'lamp',
      type: 'model',
      url: 'https://models.example.com/grow-lamp.glb',
      alt: 'The grow lamp that hangs over the window sill',
    },
    {
      id: 'log',
      type: 'form',
      collection: 'waterings',
      fields: ['plant', 'on', 'who'],
      submitLabel: 'Log watering',
    },
    { id: 'recent', type: 'list', title: 'Recent', collection: 'waterings', primary: 'plant', secondary: 'on' },
  ],
};

const TALK_PICKER: AppDocument = {
  schemaVersion: 1,
  kind: 'blocks',
  collections: [
    {
      id: 'votes',
      label: 'Votes',
      fields: [
        {
          id: 'talk',
          label: 'Talk',
          type: 'choice',
          required: true,
          options: ['Calm interfaces', 'Offline first', 'Type systems at scale'],
        },
      ],
    },
  ],
  blocks: [
    { id: 'ask', type: 'heading', text: 'Which talk should we go to?' },
    { id: 'vote', type: 'form', collection: 'votes', fields: ['talk'], submitLabel: 'Vote' },
    {
      id: 'results',
      type: 'chart',
      chart: 'donut',
      title: 'Votes so far',
      collection: 'votes',
      groupBy: 'talk',
      measure: { op: 'count' },
    },
  ],
};

const record = (id: string, msBefore: number, values: AppDataRecord['values']): AppDataRecord => ({
  id,
  values,
  createdAt: at(msBefore),
});

/** The apps a fresh backend hosts, last changed first. */
export function seedApps(): SeedApp[] {
  return [
    {
      id: 'app-reading-log',
      title: 'Reading log',
      description: 'Books finished this year, by genre.',
      document: READING_LOG,
      ownerId: MOCK_ME.id,
      ownerName: MOCK_ME.displayName,
      sharedWithMe: false,
      shareToken: null,
      version: 3,
      createdAt: at(30 * DAY_MS),
      updatedAt: at(3 * HOUR_MS),
      records: {
        books: [
          record('rec-book-1', 28 * DAY_MS, {
            title: 'The Design of Everyday Things',
            author: 'Don Norman',
            pages: 368,
            genre: 'Design',
            finished: dayOf(28 * DAY_MS),
          }),
          record('rec-book-2', 21 * DAY_MS, {
            title: 'The Dawn of Everything',
            author: 'David Graeber and David Wengrow',
            pages: 704,
            genre: 'History',
            finished: dayOf(21 * DAY_MS),
          }),
          record('rec-book-3', 12 * DAY_MS, {
            title: 'Piranesi',
            author: 'Susanna Clarke',
            pages: 272,
            genre: 'Fiction',
            finished: dayOf(12 * DAY_MS),
          }),
          record('rec-book-4', 5 * DAY_MS, {
            title: 'The Gene',
            author: 'Siddhartha Mukherjee',
            pages: 592,
            genre: 'Science',
            finished: dayOf(5 * DAY_MS),
          }),
          record('rec-book-5', 1 * DAY_MS, {
            title: 'Klara and the Sun',
            author: 'Kazuo Ishiguro',
            pages: 320,
            genre: 'Fiction',
            finished: dayOf(1 * DAY_MS),
          }),
        ],
      },
      storage: {},
    },
    {
      id: 'app-trip-budget',
      title: 'Trip budget',
      description: 'What a few nights away will cost.',
      document: TRIP_BUDGET,
      ownerId: MOCK_ME.id,
      ownerName: MOCK_ME.displayName,
      sharedWithMe: false,
      shareToken: 'share-trip-budget',
      version: 2,
      createdAt: at(9 * DAY_MS),
      updatedAt: at(2 * DAY_MS),
      records: {},
      storage: {},
    },
    {
      id: 'app-focus-timer',
      title: 'Focus timer',
      description: 'A 25-minute timer that counts finished sessions.',
      document: FOCUS_TIMER,
      ownerId: MOCK_ME.id,
      ownerName: MOCK_ME.displayName,
      sharedWithMe: false,
      shareToken: null,
      version: 1,
      createdAt: at(6 * DAY_MS),
      updatedAt: at(6 * DAY_MS),
      records: {},
      storage: { done: '3' },
    },
    {
      id: 'app-plant-watering',
      title: 'Office plants',
      description: 'Who watered what, and when.',
      document: PLANT_WATERING,
      ownerId: sam?.id ?? 'person-sam',
      ownerName: sam?.displayName ?? 'Sam Rivera',
      sharedWithMe: true,
      shareToken: null,
      version: 4,
      createdAt: at(40 * DAY_MS),
      updatedAt: at(1 * DAY_MS),
      records: {
        waterings: [
          record('rec-water-1', 4 * DAY_MS, { plant: 'Fern', on: dayOf(4 * DAY_MS), who: 'Sam' }),
          record('rec-water-2', 3 * DAY_MS, { plant: 'Fig', on: dayOf(3 * DAY_MS), who: 'Alex' }),
          record('rec-water-3', 1 * DAY_MS, { plant: 'Snake plant', on: dayOf(1 * DAY_MS), who: 'Jordan' }),
        ],
      },
      storage: {},
    },
    {
      id: 'app-talk-picker',
      title: 'Conference talk picker',
      description: 'Vote for the talk the team goes to.',
      document: TALK_PICKER,
      ownerId: alex?.id ?? 'person-alex',
      ownerName: alex?.displayName ?? 'Alex Chen',
      sharedWithMe: false,
      shareToken: LINK_ONLY_SHARE_TOKEN,
      version: 1,
      createdAt: at(2 * DAY_MS),
      updatedAt: at(2 * DAY_MS),
      records: {
        votes: [
          record('rec-vote-1', 40 * HOUR_MS, { talk: 'Calm interfaces' }),
          record('rec-vote-2', 30 * HOUR_MS, { talk: 'Offline first' }),
          record('rec-vote-3', 20 * HOUR_MS, { talk: 'Calm interfaces' }),
        ],
      },
      storage: {},
    },
  ];
}

/** The text the mock assistant answers a code app's question with (`askAppAssistant`). */
export const APP_ASSISTANT_ANSWER =
  'Here is a thought: start with the smallest version that works, use it for a day, then add what you missed.';

/** What the mock proxy answers for an allowed origin (`proxyAppFetch`). */
export const APP_PROXY_ANSWER: AppProxyFetchResult = {
  status: 200,
  contentType: 'application/json',
  body: JSON.stringify({ ok: true, note: 'Answered by the mock proxy.' }),
};

/** Errors the apps backend raises on its own (not scenario variants). */
export const appErrors = {
  notFound: apiError('not_found', 'App not found.', 'mock-req-not-found-app', false),
  staleVersion: apiError(
    'conflict',
    'The app changed since this version: reload it, or send the change again with the current version.',
    'mock-req-conflict-app',
    false,
  ),
  invalidDocument: apiError('validation', 'The app document is not valid.', 'mock-req-validation-app', false),
  forbidden: apiError('forbidden', 'Only people who can edit the app may do this.', 'mock-req-forbidden-app', false),
  collectionNotFound: apiError('not_found', 'No such collection in this app.', 'mock-req-not-found-collection', false),
  recordNotFound: apiError('not_found', 'Record not found.', 'mock-req-not-found-record', false),
  invalidRecord: apiError('validation', 'The record does not fit its collection.', 'mock-req-validation-record', false),
  versionNotFound: apiError('not_found', 'App version not found.', 'mock-req-not-found-app-version', false),
  recordQuota: apiError('quota_exceeded', 'The collection is full.', 'mock-req-quota-records', false),
  dataQuota: apiError('quota_exceeded', 'The app has used all its data space.', 'mock-req-quota-data', false),
  storageQuota: apiError('quota_exceeded', 'The app has used all its storage keys.', 'mock-req-quota-storage', false),
  invalidStorage: apiError('validation', 'The storage value is too long.', 'mock-req-validation-storage', false),
  notPermitted: apiError(
    'forbidden',
    'The app did not declare this permission, or the origin is not allowed.',
    'mock-req-forbidden-app-bridge',
    false,
  ),
} as const;

const unavailable = (what: string, requestId: string) =>
  apiError('unavailable', `${what} temporarily unavailable.`, requestId, true);

const first = seedApps()[0];
const TEMPLATE_APP: App = {
  id: first?.id ?? 'app-template',
  title: first?.title ?? '',
  description: first?.description ?? '',
  kind: 'blocks',
  owner: { id: MOCK_ME.id, displayName: MOCK_ME.displayName },
  visibility: 'private',
  version: first?.version ?? 1,
  createdAt: first?.createdAt ?? at(0),
  updatedAt: first?.updatedAt ?? at(0),
  document: first?.document ?? { schemaVersion: 1, kind: 'blocks', blocks: [] },
  share: null,
  canEdit: true,
  usage: { records: {}, dataBytes: 0, storageKeys: 0 },
};

/** A blank block app (the `empty` variant of an app answer; its id is the requested one). */
const BLANK_APP: App = {
  ...TEMPLATE_APP,
  id: 'app-blank',
  title: '',
  description: '',
  version: 1,
  document: { schemaVersion: 1, kind: 'blocks', blocks: [] },
};

const summaryOf = ({
  document: _document,
  share: _share,
  canEdit: _canEdit,
  usage: _usage,
  ...rest
}: App): AppSummary => rest;

export function createAppsMocks() {
  return {
    // Populated answers come from the backend's store (src/api/worker/mock/apps.ts); these are the template and
    // the other states.
    listApps: {
      populated: { items: [summaryOf(TEMPLATE_APP)] },
      empty: { items: [] },
      error: unavailable('Apps are', 'mock-req-list-apps'),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<AppList>,
    getApp: {
      populated: TEMPLATE_APP,
      empty: BLANK_APP,
      error: unavailable('The app is', 'mock-req-get-app'),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<App>,
    createApp: {
      success: BLANK_APP,
      error: unavailable('Apps are', 'mock-req-create-app'),
    } satisfies MockMutationVariants<App>,
    /** `?mock=updateApp:errorOnce` makes the next save a version conflict. */
    updateApp: { success: TEMPLATE_APP, error: appErrors.staleVersion } satisfies MockMutationVariants<App>,
    deleteApp: {
      success: { id: TEMPLATE_APP.id },
      error: unavailable('Apps are', 'mock-req-delete-app'),
    } satisfies MockMutationVariants<DeleteAppResult>,
    listAppVersions: {
      populated: { appId: TEMPLATE_APP.id, items: [] },
      empty: { appId: TEMPLATE_APP.id, items: [] },
      error: unavailable('The version history is', 'mock-req-list-app-versions'),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<AppVersionList>,
    restoreAppVersion: {
      success: TEMPLATE_APP,
      error: unavailable('Restoring is', 'mock-req-restore-app-version'),
    } satisfies MockMutationVariants<App>,
    listAppRecords: {
      populated: { collectionId: 'books', items: first?.records['books'] ?? [] },
      empty: { collectionId: 'books', items: [] },
      error: unavailable('The app’s data is', 'mock-req-list-app-records'),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<AppRecordList>,
    createAppRecord: {
      success: record('rec-template', 0, {}),
      error: unavailable('Saving is', 'mock-req-create-app-record'),
    } satisfies MockMutationVariants<AppDataRecord>,
    deleteAppRecord: {
      success: { id: 'rec-template' },
      error: unavailable('Deleting is', 'mock-req-delete-app-record'),
    } satisfies MockMutationVariants<DeleteAppRecordResult>,
    clearAppCollection: {
      success: { collectionId: 'books', deleted: 0 },
      error: unavailable('Deleting is', 'mock-req-clear-app-collection'),
    } satisfies MockMutationVariants<ClearAppCollectionResult>,
    publishApp: {
      success: TEMPLATE_APP,
      error: unavailable('Sharing is', 'mock-req-publish-app'),
    } satisfies MockMutationVariants<App>,
    unpublishApp: {
      success: TEMPLATE_APP,
      error: unavailable('Sharing is', 'mock-req-unpublish-app'),
    } satisfies MockMutationVariants<App>,
    getAppStorage: {
      populated: { appId: TEMPLATE_APP.id, entries: {} },
      empty: { appId: TEMPLATE_APP.id, entries: {} },
      error: unavailable('The app’s storage is', 'mock-req-get-app-storage'),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<AppStorage>,
    setAppStorageItem: {
      success: { appId: TEMPLATE_APP.id, entries: {} },
      error: unavailable('The app’s storage is', 'mock-req-set-app-storage'),
    } satisfies MockMutationVariants<AppStorage>,
    askAppAssistant: {
      success: { text: APP_ASSISTANT_ANSWER },
      error: unavailable('The assistant is', 'mock-req-ask-app-assistant'),
    } satisfies MockMutationVariants<AskAppAssistantResult>,
    proxyAppFetch: {
      success: APP_PROXY_ANSWER,
      error: unavailable('The proxy is', 'mock-req-proxy-app-fetch'),
    } satisfies MockMutationVariants<AppProxyFetchResult>,
    // @gen:mock-variants
  };
}
