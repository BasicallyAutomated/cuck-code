/**
 * The demo directory: outside services and the template's two sample plugins (the same ones the mock backend lists,
 * so the app looks the same on either). A deployment fills `integration_catalog` with its own entries (SQL, a
 * marketplace sync, an admin tool): this file is only what `pnpm server:seed` inserts.
 *
 * The plugins are real plugins written against the plugin runtime (docs/recipes/write-a-plugin.md); each manifest is
 * checked with the contract's validator (`validatePluginManifest`) before it is written.
 */
import {
  validatePluginManifest,
  type ApiScope,
  type IntegrationCategory,
  type IntegrationConfigField,
  type PluginManifest,
} from '../../../src/api/contract/index.ts';

export interface CatalogEntry {
  readonly id: string;
  readonly kind: 'service' | 'plugin';
  readonly name: string;
  readonly summary: string;
  readonly description: string;
  readonly category: IntegrationCategory;
  readonly publisher: { readonly name: string; readonly verified: boolean; readonly url: string | null };
  readonly scopes: readonly ApiScope[];
  readonly plugin: PluginManifest | null;
  readonly configFields: readonly IntegrationConfigField[];
  readonly bundleSource: string | null;
}

export const WORD_COUNT_MANIFEST: PluginManifest = {
  manifestVersion: 1,
  id: 'sample.word-count',
  version: '1.0.0',
  name: 'Word count',
  publisher: 'Template samples',
  description: 'Counts the words and characters of any message.',
  permissions: ['messages.read', 'notify'],
  contributes: { messageActions: [{ id: 'count-words', title: 'Count words', icon: 'count' }] },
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

const WORD_COUNT_SOURCE = String.raw`
plugin.onMessageAction('count-words', async ({ message }) => {
  const text = message && typeof message.text === 'string' ? message.text.trim() : '';
  const words = text === '' ? 0 : text.split(/\s+/u).length;
  const characters = [...text].length;
  await plugin.ui.notify(words + (words === 1 ? ' word, ' : ' words, ') + characters + (characters === 1 ? ' character' : ' characters'));
  return { words, characters };
});
`;

const QUICK_NOTE_SOURCE = String.raw`
const KEY = 'note';

plugin.onCommand('open-note', () => plugin.ui.openPanel('note'));

plugin.onTool('append_note', async ({ line }) => {
  if (typeof line !== 'string' || line.trim() === '') return { ok: false, error: 'line is empty' };
  const current = (await plugin.storage.get(KEY)) || '';
  await plugin.storage.set(KEY, (current === '' ? '' : current + '\n') + line.trim());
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
  let timer = 0;
  area.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => plugin.storage.set(KEY, area.value), 500);
  });
  root.append(label, area);
});
`;

const service = (
  entry: Omit<CatalogEntry, 'kind' | 'plugin' | 'configFields' | 'bundleSource'> &
    Partial<Pick<CatalogEntry, 'configFields'>>,
): CatalogEntry => ({ kind: 'service', plugin: null, configFields: [], bundleSource: null, ...entry });

const plugin = (id: string, manifest: PluginManifest, source: string): CatalogEntry => ({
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
  bundleSource: source,
});

export const DEMO_CATALOG: readonly CatalogEntry[] = [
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
  plugin('int-word-count', WORD_COUNT_MANIFEST, WORD_COUNT_SOURCE),
  plugin('int-quick-note', QUICK_NOTE_MANIFEST, QUICK_NOTE_SOURCE),
];

/** Throws unless every plugin entry's manifest passes the contract's validator (the seed and a test call it). */
export function assertValidCatalog(entries: readonly CatalogEntry[]): void {
  for (const entry of entries) {
    if (entry.plugin === null) continue;
    const result = validatePluginManifest(entry.plugin);
    if (!result.ok) throw new Error(`integration '${entry.id}': its manifest is not valid`);
  }
}
