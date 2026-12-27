/**
 * The web search provider setting (Settings › Governance › Web search), on the real local server:
 *  - the provider choice: the environment is the default with no saved setting, a saved setting wins, `none` is none;
 *  - the SearXNG adapter against a stand-in instance (the saved address is the one asked; the Brave key is sealed);
 *  - the AutoHUB adapter against a stand-in hub-tools answer (results mapped, withheld and not-linked said plainly,
 *    the untrusted envelope, the trail entry with the hub as host, and the blocks check).
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { WebSearchSettingView, WebSearchTestResult } from '../../../src/api/contract/index.ts';
import { webSearch, WebAccessError, type EgressRecord, type WebAccessDeps } from '../../core/net/web-search.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_ORG_ID } from '../auth/local.ts';
import { searchAnswerOf, searchAnswerOfCall } from '../app-link/hub-search.ts';
import { LOCAL_MODULES } from '../index.ts';
import { autohubProvider, setHubSearchPort } from './hub-search.ts';
import { resolveSearchProvider } from './web-search-setting.ts';

const TOKEN = 'local-web-search-token-0123456789abcdef0123';

describe('web search provider setting', () => {
  let t: TestServer;
  let root: string;
  let searx: Server;
  let searxUrl = '';
  const asked: string[] = [];
  const call = async <T>(method: string, url: string, body?: unknown, status = 200): Promise<T> => {
    const response = await t.request(method, url, { token: TOKEN, ...(body === undefined ? {} : { body }) });
    expect(response.statusCode, response.body).toBe(status);
    return (response.body === '' ? null : response.json<T>()) as T;
  };

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-web-search-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root }, LOCAL_MODULES);
    searx = createServer((req, res) => {
      asked.push(req.url ?? '');
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ results: [{ title: 'One', url: 'https://one.test/', content: 'first <b>hit</b>' }] }));
    });
    await new Promise<void>((resolve) => searx.listen(0, '127.0.0.1', resolve));
    searxUrl = `http://127.0.0.1:${String((searx.address() as AddressInfo).port)}`;
  }, 60_000);
  afterAll(async () => {
    await new Promise((r) => searx.close(r));
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  it('with nothing saved the environment decides, and a fresh install is off', async () => {
    const { services } = t.built;
    expect(await resolveSearchProvider(services, LOCAL_ORG_ID, {})).toBeNull();
    expect(await resolveSearchProvider(services, LOCAL_ORG_ID, { WEB_SEARCH_SEARXNG_URL: 'http://env.test' })).toEqual({
      kind: 'searxng',
      url: 'http://env.test',
    });
    expect(await resolveSearchProvider(services, LOCAL_ORG_ID, { WEB_SEARCH_BRAVE_KEY: 'k' })).toEqual({
      kind: 'brave',
      apiKey: 'k',
    });
    const view = await call<WebSearchSettingView>('GET', '/v1/governance/web-search');
    expect(view).toMatchObject({ provider: 'none', source: 'default', canChange: true, hubLinked: false });
  });

  it('a saved SearXNG address wins over the environment and is the one asked', async () => {
    const { services } = t.built;
    const saved = await call<WebSearchSettingView>('PUT', '/v1/governance/web-search', {
      provider: 'searxng',
      searxngUrl: `${searxUrl}/`,
    });
    expect(saved).toMatchObject({ provider: 'searxng', source: 'saved', searxngUrl: searxUrl });
    const provider = await resolveSearchProvider(services, LOCAL_ORG_ID, { WEB_SEARCH_SEARXNG_URL: 'http://env.test' });
    expect(provider).toEqual({ kind: 'searxng', url: searxUrl });
    const test = await call<WebSearchTestResult>('POST', '/v1/governance/web-search/test');
    expect(test).toEqual({ outcome: 'ok', results: 1 });
    expect(asked.some((url) => url.startsWith('/search?') && url.includes('format=json'))).toBe(true);
  });

  it('SearXNG without an address and an unknown address are refused; none is none even with the environment set', async () => {
    const { services } = t.built;
    await call('PUT', '/v1/governance/web-search', { provider: 'searxng', searxngUrl: null }, 400);
    await call('PUT', '/v1/governance/web-search', { provider: 'searxng', searxngUrl: 'ftp://x' }, 400);
    const off = await call<WebSearchSettingView>('PUT', '/v1/governance/web-search', { provider: 'none' });
    expect(off.provider).toBe('none');
    expect(
      await resolveSearchProvider(services, LOCAL_ORG_ID, { WEB_SEARCH_SEARXNG_URL: 'http://env.test' }),
    ).toBeNull();
    expect(await call<WebSearchTestResult>('POST', '/v1/governance/web-search/test')).toEqual({
      outcome: 'none',
      results: 0,
    });
  });

  it('the Brave key is sealed: never read back, only its hint', async () => {
    const { services } = t.built;
    await call('PUT', '/v1/governance/web-search', { provider: 'brave' }, 400);
    const view = await call<WebSearchSettingView>('PUT', '/v1/governance/web-search', {
      provider: 'brave',
      braveKey: 'brave-secret-key-1234',
    });
    expect(view.braveKeyHint).toBe('…1234');
    expect(JSON.stringify(view)).not.toContain('brave-secret');
    expect(await resolveSearchProvider(services, LOCAL_ORG_ID, {})).toEqual({
      kind: 'brave',
      apiKey: 'brave-secret-key-1234',
    });
    const cleared = await call<WebSearchSettingView>('PUT', '/v1/governance/web-search', {
      provider: 'none',
      braveKey: null,
    });
    expect(cleared.braveKeyHint).toBeNull();
  });

  it('AutoHUB chosen with the app not linked says so, plainly', async () => {
    const { services } = t.built;
    await call('PUT', '/v1/governance/web-search', { provider: 'autohub' });
    setHubSearchPort(null);
    const provider = await resolveSearchProvider(services, LOCAL_ORG_ID, {});
    expect(provider?.kind).toBe('delegated');
    expect(await call<WebSearchTestResult>('POST', '/v1/governance/web-search/test')).toEqual({
      outcome: 'not-linked',
      results: 0,
    });
  });
});

describe('the AutoHUB adapter (a stand-in hub-tools answer)', () => {
  const trail: EgressRecord[] = [];
  const deps = (provider: WebAccessDeps['provider'], refusal: string | null = null): WebAccessDeps => ({
    provider,
    hubHosts: [],
    now: () => 1,
    trail: { record: (entry) => (trail.push(entry), Promise.resolve()) },
    blocks: { refusal: () => Promise.resolve(refusal) },
  });
  const provider = (answer: string) => {
    setHubSearchPort({
      hubHost: () => Promise.resolve('hub.example.test'),
      search: () => Promise.resolve(searchAnswerOf(answer)),
    });
    return autohubProvider({} as never);
  };

  it('maps search_internet results into WebSearchResult, enveloped, with the trail naming the hub', async () => {
    trail.length = 0;
    const found = await webSearch(
      deps(
        provider(
          JSON.stringify({
            ok: true,
            via: 'direct',
            query: 'q',
            results: [
              { rank: 1, title: 'Hub hit', url: 'https://a.test/', snippet: 'a <i>snippet</i>', publishedAt: null },
              { rank: 2, title: 'no url' },
            ],
          }),
        ),
      ),
      'q',
      { sessionId: 's1' },
    );
    expect(found.results).toEqual([{ title: 'Hub hit', url: 'https://a.test/', snippet: 'a snippet' }]);
    expect(found.wrapped).toContain('<untrusted origin="web-search"');
    expect(trail).toMatchObject([{ kind: 'search', host: 'autohub', outcome: 'ok' }]);
  });

  it('reports withheld (Internet module not granted) instead of returning nothing', async () => {
    const withheld = JSON.stringify({ available: false, reason: 'module-not-granted', module: 'internet' });
    await expect(webSearch(deps(provider(withheld)), 'q', { sessionId: null })).rejects.toMatchObject({
      code: 'not_granted',
      message: 'AutoHUB search needs the Internet module on your AutoHUB account.',
    });
    expect(
      searchAnswerOfCall({ state: 'refused', tool: 'search_internet', reason: 'permission', message: 'x' }),
    ).toMatchObject({ ok: false, code: 'not_granted' });
    expect(searchAnswerOf(JSON.stringify({ ok: false, via: 'vpn', reason: 'vpn-down' }))).toMatchObject({
      ok: false,
      code: 'failed',
    });
  });

  it('is never sent when blocked, and the blocked request is written on the trail', async () => {
    trail.length = 0;
    const blocked = webSearch(deps(provider('{}'), 'Web search is blocked here.'), 'q', { sessionId: null });
    await expect(blocked).rejects.toBeInstanceOf(WebAccessError);
    expect(trail).toMatchObject([{ kind: 'search', host: 'autohub', outcome: 'blocked' }]);
  });
});
