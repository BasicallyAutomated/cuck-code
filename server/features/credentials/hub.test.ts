/**
 * The AutoHUB link belongs to the whole install and the hub answers every signed call for the LINK's owner, so only the
 * app user who made the link may list, link or reveal the hub's credentials (./hub.ts): checked at listing and again at
 * every reveal, and a link made before the owner was recorded (null) is refused for everyone. Fake values only.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppServices } from '../../core/module.ts';
import type { CredentialRow } from './service.ts';

const state = vi.hoisted(() => ({
  link: undefined as undefined | { linked_by_user_id: string | null; capabilities: string[] },
  clientCalls: 0,
}));

vi.mock('../../core/running-modules.ts', () => ({ moduleRuns: () => true }));
vi.mock('../app-link/repo.ts', () => ({ loadLink: () => Promise.resolve(state.link) }));
vi.mock('../app-link/hub-reads.ts', () => ({
  hubClientOf: () => {
    state.clientCalls += 1;
    return Promise.resolve({
      listHubCredentials: () => Promise.resolve({ credentials: [] }),
      revealHubCredential: () =>
        Promise.resolve({ state: 'ok', type: 'api_key', fields: { value: 'fake-hub-value-Zx81Qp3Lm9' } }),
    });
  },
}));

const { hubOffers, revealHub } = await import('./hub.ts');
const services = {} as AppServices;
const db = {} as never;
const hubRow = { name: 'AH_KEY', type: 'api_key', hub_credential_id: 'h1' } as unknown as CredentialRow;
const use = { tool: 'http', host: 'api.example.com', projectId: 'p1', sessionId: 's1' } as const;
const signal = new AbortController().signal;

beforeEach(() => {
  state.clientCalls = 0;
  state.link = { linked_by_user_id: 'owner', capabilities: ['hubCredentials'] };
});

describe('hub credentials belong to the person who linked the app', () => {
  it('the link’s person lists and reveals', async () => {
    expect((await hubOffers(services, db, new Map(), 'owner')).state).toBe('ok');
    expect(await revealHub(services, hubRow, use, signal, 'owner')).toEqual({ value: 'fake-hub-value-Zx81Qp3Lm9' });
  });

  it('another person on the same server sees nothing and reveals nothing, and the hub is never asked', async () => {
    expect(await hubOffers(services, db, new Map(), 'someone-else')).toEqual({ state: 'not-yours', items: [] });
    const answer = await revealHub(services, hubRow, use, signal, 'someone-else');
    expect(typeof answer).toBe('string');
    expect(state.clientCalls).toBe(0);
  });

  it('a link with no recorded owner is refused for everyone until it is made again', async () => {
    state.link = { linked_by_user_id: null, capabilities: ['hubCredentials'] };
    expect((await hubOffers(services, db, new Map(), 'owner')).state).toBe('not-yours');
    expect(typeof (await revealHub(services, hubRow, use, signal, 'owner'))).toBe('string');
    expect(state.clientCalls).toBe(0);
  });
});
