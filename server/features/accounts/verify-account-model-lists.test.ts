/**
 * verify-account-model-lists (2026-12-03: the picker did not list all of Fireworks' serverless models). The
 * server had no FIREWORKS_API_KEY; the owner's Fireworks keys were AI accounts, and only an environment key asked the
 * vendor for its list, so the picker showed the 8 shipped Fireworks models.
 *
 * Against the real server and database, with a stand-in Fireworks on a loopback port (never a real, billed call): an
 * organisation whose only Fireworks key is an AI account, with no vendor key in the environment, lists the models that
 * key's `GET /inference/v1/models` returns, in the catalogue and in the chat's picker; a model the shipped catalogue
 * does not price shows no price (null, never $0); routers, rerankers and embeddings are handled as before; a shipped
 * model the list lacks is not offered; and the key goes in the request header only.
 */
import { setLiveCatalogue } from '@cuckcode/model-routing';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AiAccount, ListModelsResult, ModelCatalogue } from '../../../src/api/contract/index.ts';
import { createGateway } from '../../core/llm/gateway.ts';
import { createLiveCatalogue } from '../../core/llm/live-catalogue.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { accountsModule } from './module.ts';

const KEY = `fw_${'a'.repeat(40)}`;
const NEW_MODEL = 'accounts/fireworks/models/qwen4-coder-480b';
const NEW_ID = `fireworks/${NEW_MODEL}`;
const LISTED = [
  { id: 'accounts/fireworks/models/glm-5p3', kind: 'HF_BASE_MODEL', supports_chat: true, context_length: 202_752 },
  { id: NEW_MODEL, kind: 'HF_BASE_MODEL', supports_chat: true, supports_tools: true, context_length: 262_144 },
  { id: 'accounts/fireworks/models/qwen3-reranker-8b', kind: 'HF_BASE_MODEL' },
  { id: 'accounts/fireworks/routers/kimi-k3-turbo', kind: 'HF_BASE_MODEL', supports_chat: true },
  { id: 'accounts/fireworks/models/nomic-embed-text-v1p5', kind: 'EMBEDDING_MODEL' },
];

describe('verify-account-model-lists', () => {
  let vendor: Server;
  let t: TestServer;
  /** Every request the stand-in got: its path and the authorization header it carried. */
  const seen: { readonly url: string; readonly authorization: string }[] = [];

  beforeAll(async () => {
    vendor = createServer((request, response) => {
      seen.push({ url: request.url ?? '', authorization: request.headers.authorization ?? '' });
      if (request.url?.startsWith('/inference/v1/models') !== true) {
        response.writeHead(404).end();
        return;
      }
      response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ data: LISTED }));
    });
    await new Promise<void>((resolve) => vendor.listen(0, '127.0.0.1', resolve));
    const port = (vendor.address() as AddressInfo).port;
    // No vendor key in the environment: only the AI account below holds one.
    t = await testServer({ FIREWORKS_BASE_URL: `http://127.0.0.1:${String(port)}/inference/v1` });
  });
  afterAll(async () => {
    setLiveCatalogue(null);
    await t.close();
    await new Promise<void>((resolve) => {
      vendor.close(() => {
        resolve();
      });
    });
  });

  const http = async <T>(method: string, url: string, body?: unknown): Promise<T> => {
    const response = await t.request(method, url, { token: '', ...(body === undefined ? {} : { body }) });
    expect(response.statusCode, response.body).toBe(200);
    return response.json<T>();
  };

  it('lists the models an AI account’s Fireworks key can use, with no vendor key in the environment', async () => {
    expect(t.built.services.config.FIREWORKS_API_KEY).toBeUndefined();
    await http<AiAccount>('POST', '/v1/ai-accounts', {
      label: 'Fireworks (the organisation’s)',
      vendor: 'fireworks',
      scope: 'organization',
      secret: KEY,
    });
    // The engine as it starts: its gateway reads the vendors' lists (a real fetch, to the stand-in only), then the
    // accounts module runs its start-up step.
    const config = t.built.services.config;
    const gateway = createGateway(config, undefined, { live: createLiveCatalogue(config, { fetch }) });
    const services = { ...t.built.services, models: gateway };
    await accountsModule.afterMigrate?.(services);
    await gateway.refresh?.({ force: true });

    const listing = seen.filter((request) => request.url.startsWith('/inference/v1/models'));
    expect(listing.length).toBeGreaterThan(0);
    expect(listing.every((request) => request.authorization === `Bearer ${KEY}`)).toBe(true);
    expect(seen.every((request) => !request.url.includes(KEY))).toBe(true);

    const { models } = await http<ModelCatalogue>('GET', '/v1/models/catalogue');
    const byId = new Map(models.map((model) => [model.id, model]));
    const fresh = byId.get(NEW_ID);
    expect(fresh, 'the model the key lists').toMatchObject({ listed: true, available: true, contextTokens: 262_144 });
    // Not on the shipped price list: no price known, never $0.
    expect(fresh?.price).toBeNull();
    expect(byId.get('fireworks/glm-5p3')).toMatchObject({ listed: true, available: true, contextTokens: 202_752 });
    // A shipped Fireworks model this key's list lacks is not offered.
    expect(byId.get('fireworks/kimi-k3')).toMatchObject({ listed: false, available: false });
    // Routers and rerankers stay out (a shipped reranker keeps its entry); an embedding model is an embedder only.
    expect(models.some((model) => model.id.includes('/routers/'))).toBe(false);
    expect(byId.get(`fireworks/accounts/fireworks/models/nomic-embed-text-v1p5`)?.capabilities).toEqual(['embeddings']);

    const picker = await http<ListModelsResult>('GET', '/v1/models');
    const ids = picker.models.map((model) => model.id);
    expect(ids).toContain(NEW_ID);
    expect(ids).toContain('fireworks/glm-5p3');
    expect(ids.some((id) => id.includes('reranker') || id.includes('embed') || id.includes('/routers/'))).toBe(false);
  });
});
