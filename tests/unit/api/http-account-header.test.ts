/**
 * The organisation a device chose (accounts phase 2e; src/api/worker/local-engine.ts › ACCOUNT_HEADER): HttpBackend
 * sends it as `x-cuck-account` with every request, and as `?account=` on the realtime socket's URL (a browser's
 * WebSocket cannot set a header), still after the engine moved (`retarget`). No choice, or a value that is not a
 * well-formed organisation id (a line break would make every request throw), sends nothing. The mock backend answers
 * in the chosen organisation when the sample person belongs to it, and in their personal one otherwise, as the engine.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HttpBackend } from '../../../src/api/worker/http-backend.ts';
import { ACCOUNT_HEADER, accountChoiceOf } from '../../../src/api/worker/local-engine.ts';
import { realtimeUrl, type SocketLike } from '../../../src/api/worker/realtime-socket.ts';
import { MY_ORGANIZATIONS, SHARED_ORGANIZATION } from '../../../src/mocks/organizations.mock.ts';
import { MOCK_SESSION } from '../../../src/mocks/auth.mock.ts';
import { withClient } from './backend-client.ts';
import { backend, ctx, disposeMockBackends } from './mock-harness.ts';

const BASE = 'https://api.example.test';
const MOVED = 'https://moved.example.test';
const ORG = '0193a1b2-7c4d-7e8f-9a0b-1c2d3e4f5a6b';
const json = (body: unknown): Response =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });

class FakeSocket implements SocketLike {
  onopen: ((event: unknown) => void) | null = null;
  onmessage: ((event: { readonly data: unknown }) => void) | null = null;
  onclose: ((event: { readonly code: number }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  readonly url: string;
  constructor(url: string) {
    this.url = url;
  }
  send(): void {
    // The hello is not what these tests look at.
  }
  close(): void {
    // Closed by the backend itself (a retarget, dispose): nothing follows.
  }
}

function setup(account: string | null | undefined) {
  const headers: Headers[] = [];
  const sockets: FakeSocket[] = [];
  const http = new HttpBackend({
    baseUrl: BASE,
    allowedOrigins: [BASE, MOVED],
    selfOrigin: 'https://app.example.test',
    ...(account === undefined ? {} : { account }),
    fetch: (_url, init) => {
      headers.push(new Headers(init.headers));
      return Promise.resolve(json(MOCK_SESSION));
    },
    openSocket: (url) => {
      const socket = new FakeSocket(url);
      sockets.push(socket);
      return socket;
    },
  });
  return { http, client: withClient(http), headers, sockets };
}

afterEach(() => {
  disposeMockBackends();
});

describe('the chosen organisation on the wire (x-cuck-account)', () => {
  it('rides every request, reads and writes alike', async () => {
    const t = setup(ORG);
    await t.client.getSession();
    await t.client.listMyOrganizations().catch(() => undefined);
    await t.client.changeOwnPassword({ current: 'old password', password: 'a new password' }).catch(() => undefined);
    expect(t.headers).toHaveLength(3);
    expect(t.headers.map((each) => each.get(ACCOUNT_HEADER))).toEqual([ORG, ORG, ORG]);
    t.http.dispose();
  });

  it('is absent without a choice, and for a value that is no organisation id', async () => {
    for (const account of [undefined, null, '', 'org\r\nx-evil: 1', 'a b', '../up', 'x'.repeat(200)]) {
      const t = setup(account);
      await t.client.getSession();
      expect(t.headers[0]?.has(ACCOUNT_HEADER), String(account)).toBe(false);
      t.http.dispose();
    }
  });

  it('names the organisation on the realtime socket’s URL, also after the engine moved', async () => {
    const t = setup(ORG);
    t.http.setRealtime(true);
    await vi.waitFor(() => {
      expect(t.sockets).toHaveLength(1);
    });
    const first = new URL(t.sockets[0]?.url ?? '');
    expect(first.protocol).toBe('wss:');
    expect(first.pathname).toBe('/v1/realtime');
    expect(first.searchParams.get('account')).toBe(ORG);

    t.http.retarget({ baseUrl: MOVED, bearer: null });
    await vi.waitFor(() => {
      expect(t.sockets.length).toBeGreaterThan(1);
    });
    const moved = new URL(t.sockets.at(-1)?.url ?? '');
    expect(moved.origin).toBe('wss://moved.example.test');
    expect(moved.searchParams.get('account')).toBe(ORG);
    t.http.dispose();
  });

  it('leaves the socket’s URL alone without a choice', async () => {
    const t = setup(undefined);
    t.http.setRealtime(true);
    await vi.waitFor(() => {
      expect(t.sockets).toHaveLength(1);
    });
    expect(new URL(t.sockets[0]?.url ?? '').search).toBe('');
    t.http.dispose();
  });

  it('realtimeUrl adds ?account= only when given one', () => {
    expect(realtimeUrl(`${BASE}/`, '/v1/realtime')).toBe('wss://api.example.test/v1/realtime');
    expect(realtimeUrl('http://127.0.0.1:4000', '/v1/realtime', ORG)).toBe(
      `ws://127.0.0.1:4000/v1/realtime?account=${ORG}`,
    );
  });

  it('accountChoiceOf takes the engine’s ids and nothing else', () => {
    expect(accountChoiceOf(ORG)).toBe(ORG);
    expect(accountChoiceOf('00000000-0000-4000-8000-000000000002')).toBe('00000000-0000-4000-8000-000000000002');
    expect(accountChoiceOf('org-mock-1')).toBe('org-mock-1');
    for (const bad of [null, undefined, 42, '', ' org', 'org x', 'org\n', '-org', 'é', 'x'.repeat(129)]) {
      expect(accountChoiceOf(bad), String(bad)).toBeNull();
    }
  });
});

describe('the mock answers in the chosen organisation (as the engine’s principalFor)', () => {
  it('a member’s choice is where the requests act; anything else is the personal organisation', async () => {
    const personal = MY_ORGANIZATIONS.find((organization) => organization.personal)?.id;
    await expect(backend().listMyOrganizations(ctx())).resolves.toMatchObject({ currentId: personal });
    await expect(backend({ account: SHARED_ORGANIZATION.id }).listMyOrganizations(ctx())).resolves.toMatchObject({
      currentId: SHARED_ORGANIZATION.id,
    });
    await expect(backend({ account: 'org-not-a-member' }).listMyOrganizations(ctx())).resolves.toMatchObject({
      currentId: personal,
    });
  });
});
