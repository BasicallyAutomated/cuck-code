/**
 * Stub data for credentials (/v1/credentials). ALL credentials mock data lives here. `populated` is a person with an
 * API token, a login and a credential linked from AutoHUB; `empty` has none yet. No variant holds a value: the API
 * never answers one.
 */
import type { Credential, CredentialList, CredentialUseList } from '../api/contract/index.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';
import { apiError } from './errors.ts';
import type { MockVariants } from './types.ts';

const day = (n: number) => new Date(MOCK_EPOCH_MS - n * 86_400_000).toISOString();

export const githubToken: Credential = {
  id: 'cred-001',
  name: 'GITHUB_TOKEN',
  type: 'api_key',
  description: 'Pushes to the release repository.',
  source: 'app',
  hubCredentialId: null,
  fields: [{ key: 'value', secret: true, present: true, shown: '4f2a' }],
  fingerprint: '9c1e0b7a44d2',
  rules: { projectIds: null, tools: ['exec', 'http'], hosts: ['api.github.com'], trusted: false, fillAnywhere: false },
  env: ['GITHUB_TOKEN'],
  placeholders: ['{{cred:GITHUB_TOKEN}}', '{{cred:GITHUB_TOKEN.value}}'],
  createdAt: day(20),
  updatedAt: day(4),
  lastUsedAt: day(1),
};

const stagingLogin: Credential = {
  id: 'cred-002',
  name: 'STAGING_ADMIN',
  type: 'login',
  description: 'The staging dashboard.',
  source: 'app',
  hubCredentialId: null,
  fields: [
    { key: 'password', secret: true, present: true, shown: null },
    { key: 'username', secret: false, present: true, shown: 'admin@example.org' },
    { key: 'totp', secret: true, present: true, shown: null },
  ],
  fingerprint: '03bd6e1f9a20',
  rules: {
    projectIds: ['proj-001'],
    tools: ['http', 'browser'],
    hosts: ['staging.example.org'],
    trusted: false,
    fillAnywhere: false,
  },
  env: ['STAGING_ADMIN_PASSWORD', 'STAGING_ADMIN_USERNAME', 'STAGING_ADMIN_TOTP'],
  placeholders: [
    '{{cred:STAGING_ADMIN}}',
    '{{cred:STAGING_ADMIN.password}}',
    '{{cred:STAGING_ADMIN.username}}',
    '{{cred:STAGING_ADMIN.totp}}',
  ],
  createdAt: day(12),
  updatedAt: day(12),
  lastUsedAt: null,
};

const hubKey: Credential = {
  id: 'cred-003',
  name: 'MAPS_API_KEY',
  type: 'api_key',
  description: 'Kept in AutoHUB; asked for at the moment of use.',
  source: 'hub',
  hubCredentialId: 'hub-cred-77',
  fields: [{ key: 'value', secret: true, present: true, shown: 'k9Qz' }],
  fingerprint: null,
  rules: { projectIds: null, tools: ['http'], hosts: ['maps.example.com'], trusted: true, fillAnywhere: false },
  env: ['MAPS_API_KEY'],
  placeholders: ['{{cred:MAPS_API_KEY}}', '{{cred:MAPS_API_KEY.value}}'],
  createdAt: day(3),
  updatedAt: day(3),
  lastUsedAt: day(2),
};

export const listCredentialsMock = {
  populated: {
    items: [githubToken, stagingLogin, hubKey],
    hub: {
      state: 'ok',
      items: [
        {
          hubCredentialId: 'hub-cred-77',
          name: 'MAPS_API_KEY',
          type: 'api_key',
          description: 'The maps account.',
          mask: 'k9Qz',
          linkedAs: 'cred-003',
        },
        {
          hubCredentialId: 'hub-cred-78',
          name: 'MAIL_RELAY',
          type: 'login',
          description: 'The office mail relay.',
          mask: null,
          linkedAs: null,
        },
      ],
    },
  },
  empty: { items: [], hub: { state: 'not-linked', items: [] } },
  error: apiError('server', 'Credentials could not be loaded.', 'mock-req-credentials', true),
  loading: { delayMs: 1_200 },
} satisfies MockVariants<CredentialList>;

export const listCredentialUsesMock = {
  populated: {
    items: [
      {
        id: 'use-001',
        at: day(1),
        tool: 'http',
        host: 'api.github.com',
        sessionId: 'session-001',
        projectId: 'proj-001',
        outcome: 'used',
        detail: 'GET https://api.github.com/user',
      },
      {
        id: 'use-002',
        at: day(2),
        tool: 'http',
        host: 'paste.example.net',
        sessionId: 'session-001',
        projectId: 'proj-001',
        outcome: 'refused',
        detail: 'paste.example.net is not one of its hosts',
      },
    ],
  },
  empty: { items: [] },
  error: apiError('server', 'The usage log could not be loaded.', 'mock-req-credential-uses', true),
  loading: { delayMs: 900 },
} satisfies MockVariants<CredentialUseList>;

/** What a new mock credential shows: its placeholder, and a linked hub credential's one field (no value). */
export const mockPlaceholdersOf = (name: string): readonly string[] => [`{{cred:${name}}}`];
export const mockHubField = (mask: string | null) =>
  [{ key: 'value', secret: true, present: true, shown: mask }] as const;

/** The answer for an id the person has no credential by. */
export const credentialNotFound = apiError('not_found', 'The credential does not exist.', 'mock-req-cred-404', false);

const mutationError = {
  error: apiError('validation', 'That credential could not be saved.', 'mock-req-cred-w', false),
};

export function createCredentialsMocks() {
  return {
    listCredentials: listCredentialsMock,
    createCredential: mutationError,
    updateCredential: mutationError,
    replaceCredentialValue: mutationError,
    deleteCredential: mutationError,
    listCredentialUses: listCredentialUsesMock,
    linkHubCredential: mutationError,
    // @gen:mock-variants
  };
}
