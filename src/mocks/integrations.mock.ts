/**
 * Stub data for the integrations API: the directory (outside services and two sample plugins), what is installed,
 * and the sample plugins' code. ALL of its mock data lives here, keyed by endpoint id (the `?mock=` grammar picks a
 * variant). Timestamps are fixed relative to MOCK_EPOCH_MS.
 *
 * The two sample plugins are real plugins written against the plugin runtime (packages/ui/src/Plugins/PluginFrame,
 * docs/recipes/write-a-plugin.md); they run in the apps sandbox like any other:
 *  - "Word count": a message action that counts the words of a message and says so (`messages.read`, `notify`);
 *  - "Quick note": a side panel with a note kept in the plugin's storage, a palette command that opens it, a settings
 *    section, and a chat tool that appends a line (`storage`, `notify`).
 */
import type {
  Integration,
  IntegrationList,
  InstalledPlugin,
  InstalledPluginList,
  PluginBundle,
  PluginManifest,
  PluginStorage,
} from '../api/contract/index.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';
import { apiError } from './errors.ts';
import type { MockMutationVariants, MockVariants } from './types.ts';

const DAY_MS = 24 * 60 * 60_000;
const at = (msBefore: number): string => new Date(MOCK_EPOCH_MS - msBefore).toISOString();

export const WORD_COUNT_MANIFEST: PluginManifest = {
  manifestVersion: 1,
  id: 'sample.word-count',
  version: '1.0.0',
  name: 'Word count',
  publisher: 'Template samples',
  description: 'Counts the words and characters of any message.',
  permissions: ['messages.read', 'notify'],
  contributes: {
    messageActions: [{ id: 'count-words', title: 'Count words', icon: 'count' }],
  },
};

export const QUICK_NOTE_MANIFEST: PluginManifest = {
  manifestVersion: 1,
  id: 'sample.quick-note',
  version: '1.0.0',
  name: 'Quick note',
  publisher: 'Template samples',
  description: 'A scratch note beside any page, kept for you.',
  permissions: ['storage', 'notify'],
  contributes: {
    panels: [{ id: 'note', title: 'Quick note', icon: 'note' }],
    commands: [{ id: 'open-note', title: 'Open quick note', icon: 'note' }],
    settingsSections: [{ id: 'note-settings', title: 'Quick note' }],
    tools: [
      {
        name: 'append_note',
        description: 'Adds a line to the person’s quick note.',
        inputSchema: {
          type: 'object',
          properties: { line: { type: 'string', description: 'The line to add.' } },
          required: ['line'],
        },
      },
    ],
  },
};

/**
 * The Word count plugin's code (plain browser JavaScript, run in the sandbox after the plugin runtime). Its
 * message action reads the message's text (it declared `messages.read`) and reports through `plugin.ui.notify`.
 */
export const WORD_COUNT_SOURCE = String.raw`
plugin.onMessageAction('count-words', async ({ message }) => {
  const text = message && typeof message.text === 'string' ? message.text.trim() : '';
  const words = text === '' ? 0 : text.split(/\s+/u).length;
  const characters = [...text].length;
  await plugin.ui.notify(words + (words === 1 ? ' word, ' : ' words, ') + characters + (characters === 1 ? ' character' : ' characters'));
  return { words, characters };
});
`;

/**
 * The Quick note plugin's code: a panel with a text area saved to the plugin's storage, the same note's settings
 * (one switch), the command that opens the panel, and the chat tool that appends a line.
 */
export const QUICK_NOTE_SOURCE = String.raw`
const KEY = 'note';
const STAMP = 'stamp-lines';

const stamped = async (line) => ((await plugin.storage.get(STAMP)) === 'on' ? new Date().toISOString().slice(0, 10) + ' ' + line : line);

plugin.onCommand('open-note', () => plugin.ui.openPanel('note'));

plugin.onTool('append_note', async ({ line }) => {
  if (typeof line !== 'string' || line.trim() === '') return { ok: false, error: 'line is empty' };
  const current = (await plugin.storage.get(KEY)) || '';
  await plugin.storage.set(KEY, (current === '' ? '' : current + '\n') + (await stamped(line.trim())));
  return { ok: true };
});

plugin.renderPanel('note', async (root) => {
  const label = document.createElement('label');
  label.textContent = 'Your note';
  label.htmlFor = 'note';
  const area = document.createElement('textarea');
  area.id = 'note';
  area.rows = 10;
  area.value = (await plugin.storage.get(KEY)) || '';
  const status = document.createElement('p');
  status.className = 'plugin-hint';
  status.setAttribute('role', 'status');
  let timer = 0;
  area.addEventListener('input', () => {
    clearTimeout(timer);
    status.textContent = 'Saving…';
    timer = setTimeout(async () => {
      await plugin.storage.set(KEY, area.value);
      status.textContent = 'Saved';
    }, 500);
  });
  root.append(label, area, status);
});

plugin.renderSettings('note-settings', async (root) => {
  const row = document.createElement('label');
  row.className = 'plugin-row';
  const box = document.createElement('input');
  box.type = 'checkbox';
  box.checked = (await plugin.storage.get(STAMP)) === 'on';
  box.addEventListener('change', async () => {
    await plugin.storage.set(STAMP, box.checked ? 'on' : 'off');
    await plugin.ui.notify(box.checked ? 'New lines get a date' : 'New lines get no date');
  });
  row.append(box, document.createTextNode(' Put the date before lines the assistant adds'));
  root.append(row);
});
`;

/** The sample plugins' directory entries (`Integration.id`), on purpose not their plugin ids. */
export const PLUGIN_INTEGRATION_IDS = { wordCount: 'int-word-count', quickNote: 'int-quick-note' } as const;

/** The bundles the mock serves, by plugin id. */
export const PLUGIN_SOURCES: Readonly<Record<string, string>> = {
  [WORD_COUNT_MANIFEST.id]: WORD_COUNT_SOURCE,
  [QUICK_NOTE_MANIFEST.id]: QUICK_NOTE_SOURCE,
};

const service = (
  entry: Omit<Integration, 'kind' | 'plugin' | 'installation' | 'configFields'> &
    Partial<Pick<Integration, 'installation' | 'configFields'>>,
): Integration => ({ kind: 'service', plugin: null, installation: null, configFields: [], ...entry });

/** A plugin's directory entry: its own id (`int-…`), not the manifest's (installing adds the plugin under that one). */
const plugin = (id: string, manifest: PluginManifest, installedAt: string | null): Integration => ({
  id,
  kind: 'plugin',
  name: manifest.name,
  summary: manifest.description,
  description: `${manifest.description} A plugin runs inside the app, in a sandbox, and can only do what it lists below.`,
  category: 'productivity',
  publisher: { name: manifest.publisher, verified: true, url: null },
  scopes: [],
  plugin: manifest,
  configFields: [],
  installation: installedAt === null ? null : { installedAt, grantedScopes: [], config: {}, status: 'active' },
});

const DIRECTORY: readonly Integration[] = [
  service({
    id: 'int-ticket-desk',
    name: 'Ticket desk',
    summary: 'Turn conversations into support tickets.',
    description:
      'Creates a ticket from any conversation, keeps its status in sync and posts replies back. Your team sees the whole thread in the ticket.',
    category: 'communication',
    publisher: { name: 'Ticket Desk Inc.', verified: true, url: 'https://tickets.example.com' },
    scopes: ['conversations:read', 'messages:read', 'messages:write'],
    configFields: [
      {
        kind: 'text',
        id: 'project',
        label: 'Project key',
        required: true,
        placeholder: 'SUP',
        description: 'Where new tickets go.',
      },
      {
        kind: 'select',
        id: 'priority',
        label: 'Priority of new tickets',
        required: true,
        options: [
          { value: 'low', label: 'Low' },
          { value: 'normal', label: 'Normal' },
          { value: 'high', label: 'High' },
        ],
      },
      { kind: 'switch', id: 'notify', label: 'Tell me when a ticket is assigned' },
    ],
    installation: {
      installedAt: at(18 * DAY_MS),
      grantedScopes: ['conversations:read', 'messages:read', 'messages:write'],
      config: { project: 'SUP', priority: 'normal', notify: true },
      status: 'active',
    },
  }),
  service({
    id: 'int-calendar-sync',
    name: 'Calendar sync',
    summary: 'See meetings next to the conversations about them.',
    description: 'Links calendar events to conversations and documents, and suggests a follow-up after each meeting.',
    category: 'productivity',
    publisher: { name: 'Calendarly', verified: true, url: 'https://calendar.example.com' },
    scopes: ['profile:read', 'conversations:read', 'documents:read'],
  }),
  service({
    id: 'int-code-host',
    name: 'Code host',
    summary: 'Pull requests and issues in your conversations.',
    description: 'Shows pull request and issue previews, and lets the assistant read the files you link.',
    category: 'developer',
    publisher: { name: 'Codehost', verified: true, url: 'https://code.example.com' },
    scopes: ['conversations:read', 'messages:write', 'files:read'],
    configFields: [{ kind: 'text', id: 'org', label: 'Organization', required: true, placeholder: 'acme' }],
    installation: {
      installedAt: at(2 * DAY_MS),
      grantedScopes: ['conversations:read', 'messages:write', 'files:read'],
      config: {},
      status: 'needs_attention',
    },
  }),
  service({
    id: 'int-cloud-drive',
    name: 'Cloud drive',
    summary: 'Attach files from your drive, keep them in sync.',
    description: 'Browse your drive from the composer and keep attached files up to date.',
    category: 'files',
    publisher: { name: 'Drivebox', verified: false, url: 'https://drive.example.com' },
    scopes: ['files:read', 'files:write'],
  }),
  service({
    id: 'int-crm',
    name: 'Pipeline CRM',
    summary: 'Log customer conversations to their deal.',
    description: 'Matches conversations to contacts and deals, and logs a summary on the deal.',
    category: 'sales',
    publisher: { name: 'Pipeline', verified: true, url: 'https://crm.example.com' },
    scopes: ['conversations:read', 'messages:read'],
  }),
  service({
    id: 'int-analytics',
    name: 'Product analytics',
    summary: 'Usage reports from your apps and documents.',
    description: 'Builds weekly reports of how your published apps and documents are used.',
    category: 'analytics',
    publisher: { name: 'Insightful', verified: false, url: null },
    scopes: ['apps:read', 'documents:read', 'webhooks:manage'],
  }),
  plugin(PLUGIN_INTEGRATION_IDS.wordCount, WORD_COUNT_MANIFEST, at(5 * DAY_MS)),
  plugin(PLUGIN_INTEGRATION_IDS.quickNote, QUICK_NOTE_MANIFEST, at(4 * DAY_MS)),
];

const INSTALLED_PLUGINS: readonly InstalledPlugin[] = [
  {
    id: WORD_COUNT_MANIFEST.id,
    integrationId: PLUGIN_INTEGRATION_IDS.wordCount,
    manifest: WORD_COUNT_MANIFEST,
    enabled: true,
    installedAt: at(5 * DAY_MS),
  },
  {
    id: QUICK_NOTE_MANIFEST.id,
    integrationId: PLUGIN_INTEGRATION_IDS.quickNote,
    manifest: QUICK_NOTE_MANIFEST,
    enabled: true,
    installedAt: at(4 * DAY_MS),
  },
];

/** The plugins' storage as the mock starts it (per plugin). */
const PLUGIN_STORAGE: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  [QUICK_NOTE_MANIFEST.id]: { note: 'Ask about the Q3 launch dates\nShare the habit tracker with Robin' },
};

/** Everything the integrations mock fragment starts from (it keeps its own changes in memory). */
export function integrationsSeed() {
  return { directory: DIRECTORY, plugins: INSTALLED_PLUGINS, storage: PLUGIN_STORAGE, sources: PLUGIN_SOURCES };
}

export const INTEGRATIONS_ERRORS = {
  notFound: apiError('not_found', 'Integration not found.', 'mock-req-not-found-integration', false),
  pluginNotFound: apiError('not_found', 'Plugin not installed.', 'mock-req-not-found-plugin', false),
  alreadyInstalled: apiError('conflict', 'It is already installed.', 'mock-req-conflict-installed', false),
  notInstalled: apiError('conflict', 'It is not installed.', 'mock-req-conflict-not-installed', false),
  scopesMismatch: apiError(
    'validation',
    'Grant exactly the scopes the integration asks for.',
    'mock-req-validation-grant',
    false,
  ),
  configMissing: apiError('validation', 'A required setting is empty.', 'mock-req-validation-config', false),
  noStorage: apiError(
    'forbidden',
    'The plugin did not declare the storage permission.',
    'mock-req-forbidden-storage',
    false,
  ),
  storageQuota: apiError('quota_exceeded', 'The plugin’s storage is full.', 'mock-req-quota-plugin-storage', false),
} as const;

const unavailable = (requestId: string) =>
  apiError('unavailable', 'Integrations are temporarily unavailable.', requestId, true);

const LOADING = { delayMs: 1_600 } as const;
const AN_INTEGRATION = DIRECTORY[0] as Integration;
const A_PLUGIN = INSTALLED_PLUGINS[0] as InstalledPlugin;

export function createIntegrationsMocks() {
  return {
    listIntegrations: {
      populated: { integrations: DIRECTORY },
      empty: { integrations: [] },
      error: unavailable('mock-req-list-integrations'),
      loading: LOADING,
    } satisfies MockVariants<IntegrationList>,
    getIntegration: {
      populated: AN_INTEGRATION,
      empty: AN_INTEGRATION,
      error: unavailable('mock-req-get-integration'),
      loading: LOADING,
    } satisfies MockVariants<Integration>,
    installIntegration: {
      success: AN_INTEGRATION,
      error: unavailable('mock-req-install-integration'),
    } satisfies MockMutationVariants<Integration>,
    updateIntegration: {
      success: AN_INTEGRATION,
      error: unavailable('mock-req-update-integration'),
    } satisfies MockMutationVariants<Integration>,
    uninstallIntegration: {
      success: AN_INTEGRATION,
      error: unavailable('mock-req-uninstall-integration'),
    } satisfies MockMutationVariants<Integration>,
    listPlugins: {
      populated: { plugins: INSTALLED_PLUGINS },
      empty: { plugins: [] },
      error: unavailable('mock-req-list-plugins'),
      loading: LOADING,
    } satisfies MockVariants<InstalledPluginList>,
    getPluginBundle: {
      populated: { pluginId: A_PLUGIN.id, version: A_PLUGIN.manifest.version, source: WORD_COUNT_SOURCE },
      empty: { pluginId: A_PLUGIN.id, version: A_PLUGIN.manifest.version, source: '' },
      error: unavailable('mock-req-get-plugin-bundle'),
      loading: LOADING,
    } satisfies MockVariants<PluginBundle>,
    updatePlugin: {
      success: A_PLUGIN,
      error: unavailable('mock-req-update-plugin'),
    } satisfies MockMutationVariants<InstalledPlugin>,
    getPluginStorage: {
      populated: { entries: {} },
      empty: { entries: {} },
      error: unavailable('mock-req-get-plugin-storage'),
      loading: LOADING,
    } satisfies MockVariants<PluginStorage>,
    setPluginStorageItem: {
      success: { entries: {} },
      error: unavailable('mock-req-set-plugin-storage-item'),
    } satisfies MockMutationVariants<PluginStorage>,
    // @gen:mock-variants
  };
}
