/**
 * Credentials' mock fragment: an in-memory list seeded from src/mocks/credentials.mock.ts. A create or a replace keeps
 * no value (the mock, like the server, never answers one): only a mask of a long secret.
 */
import type { Credential, CredentialFieldView, credentialsApi } from '../../contract/index.ts';
import { CREDENTIAL_TYPE_FIELDS } from '../../contract/index.ts';
import {
  createCredentialsMocks,
  credentialNotFound,
  mockHubField,
  mockPlaceholdersOf,
} from '../../../mocks/credentials.mock.ts';
import { ApiFailure } from '../../errors.ts';
import type { MockFeature, MockFragment } from './context.ts';

const maskOf = (value: string): string | null => (value.length >= 12 ? value.slice(-4) : null);

function viewsOf(type: Credential['type'], fields: Readonly<Record<string, string>>): CredentialFieldView[] {
  if (type === 'env_set') {
    return Object.entries(fields).map(([key, value]) => ({ key, secret: true, present: true, shown: maskOf(value) }));
  }
  return CREDENTIAL_TYPE_FIELDS[type].map((spec) => {
    const value = fields[spec.key] ?? '';
    return {
      key: spec.key,
      secret: spec.secret,
      present: value !== '',
      shown: value === '' ? null : spec.secret ? maskOf(value) : value,
    };
  });
}

export const createCredentialsMock: MockFeature<typeof credentialsApi> = (mock) => {
  const data = mock.data.endpoints;
  let items: Credential[] = [...data.listCredentials.populated.items];
  const find = (id: string): Credential => {
    const found = items.find((item) => item.id === id);
    if (found === undefined) throw new ApiFailure(credentialNotFound.error);
    return found;
  };
  const replace = (next: Credential): Credential => {
    items = items.map((item) => (item.id === next.id ? next : item));
    return next;
  };
  return {
    listCredentials: (_params, ctx) =>
      mock.query('listCredentials', undefined, {}, ctx, data.listCredentials, (mode) =>
        mode === 'empty' ? data.listCredentials.empty : { ...data.listCredentials.populated, items },
      ),
    createCredential: ({ body }, ctx) =>
      mock.mutation('createCredential', { name: body.name }, ctx, data.createCredential, () => {
        const at = mock.iso();
        const created: Credential = {
          id: mock.newId(),
          name: body.name,
          type: body.type,
          description: body.description ?? '',
          source: 'app',
          hubCredentialId: null,
          fields: viewsOf(body.type, body.fields),
          fingerprint: mock
            .newId()
            .replace(/[^0-9a-f]/g, '0')
            .slice(0, 12)
            .padEnd(12, '0'),
          rules: body.rules,
          env: [body.name],
          placeholders: mockPlaceholdersOf(body.name),
          createdAt: at,
          updatedAt: at,
          lastUsedAt: null,
        };
        items = [...items, created];
        return created;
      }),
    updateCredential: ({ path, body }, ctx) =>
      mock.mutation('updateCredential', path, ctx, data.updateCredential, () => {
        const item = find(path.credentialId);
        return replace({
          ...item,
          ...(body.description === undefined ? {} : { description: body.description }),
          ...(body.rules === undefined ? {} : { rules: body.rules }),
          updatedAt: mock.iso(),
        });
      }),
    replaceCredentialValue: ({ path, body }, ctx) =>
      mock.mutation('replaceCredentialValue', path, ctx, data.replaceCredentialValue, () => {
        const item = find(path.credentialId);
        return replace({ ...item, fields: viewsOf(item.type, body.fields), updatedAt: mock.iso() });
      }),
    deleteCredential: ({ path }, ctx) =>
      mock.mutation('deleteCredential', path, ctx, data.deleteCredential, () => {
        items = items.filter((item) => item.id !== path.credentialId);
        return null;
      }),
    listCredentialUses: (params, ctx) =>
      mock.query('listCredentialUses', params.path.credentialId, {}, ctx, data.listCredentialUses, (mode) => {
        find(params.path.credentialId);
        return mode === 'empty' ? data.listCredentialUses.empty : data.listCredentialUses.populated;
      }),
    linkHubCredential: ({ body }, ctx) =>
      mock.mutation('linkHubCredential', { hubCredentialId: body.hubCredentialId }, ctx, data.linkHubCredential, () => {
        const offer = data.listCredentials.populated.hub.items.find(
          (item) => item.hubCredentialId === body.hubCredentialId,
        );
        if (offer === undefined) throw new ApiFailure(credentialNotFound.error);
        const at = mock.iso();
        const name = body.name ?? offer.name;
        const linked: Credential = {
          id: mock.newId(),
          name,
          type: offer.type,
          description: offer.description,
          source: 'hub',
          hubCredentialId: offer.hubCredentialId,
          fields: mockHubField(offer.mask),
          fingerprint: null,
          rules: body.rules,
          env: [name],
          placeholders: mockPlaceholdersOf(name),
          createdAt: at,
          updatedAt: at,
          lastUsedAt: null,
        };
        items = [...items, linked];
        return linked;
      }),
  };
};

export const credentialsMockFragment: MockFragment<typeof credentialsApi> = {
  data: createCredentialsMocks,
  handlers: createCredentialsMock,
};
