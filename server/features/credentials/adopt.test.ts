/**
 * A credential the linked AutoHUB shares with this app is usable by the NAME the hub gave it (./adopt.ts), without the
 * person linking it by hand first: openForUse links it for the asking project and tool, untrusted, so its first use
 * still asks the person. Reproduces the 2026-12-08 refusal ("AH_… is not one of your credentials") of a website key an
 * accepted AutoHUB card had shared. Fake store and hub; fake values only.
 */
import type { AgentSession } from '@cuckcode/agent-runtime';
import type { CredentialAsk } from '@cuckcode/agent-runtime/tools';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Principal } from '../../core/auth/principal.ts';
import type { AppServices } from '../../core/module.ts';

const state = vi.hoisted(() => ({
  rows: [] as unknown[],
  offers: [] as {
    hubCredentialId: string;
    linkId: string;
    name: string;
    type: string;
    description: string;
    mask: null;
    linkedAs: string | null;
  }[],
  hubState: 'ok',
  linked: [] as { hubCredentialId: string; rules: unknown }[],
}));

vi.mock('./service.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./service.ts')>()),
  rowsOf: () => Promise.resolve(state.rows),
  recordUse: () => Promise.resolve(),
  storeRevision: () => 1,
  linkHub: (
    _env: unknown,
    _user: string,
    body: {
      hubCredentialId: string;
      linkId: string;
      rules: { projectIds: string[] | null; tools: string[]; hosts: string[]; trusted: boolean; fillAnywhere: boolean };
    },
    offer: { name: string; type: string },
  ) => {
    state.linked.push({ hubCredentialId: body.hubCredentialId, rules: body.rules });
    state.rows.push({
      id: `row-${body.hubCredentialId}`,
      user_id: 'u1',
      name: offer.name,
      type: offer.type,
      description: '',
      source: 'hub',
      hub_credential_id: body.hubCredentialId,
      hub_link_id: body.linkId,
      sealed: null,
      fields: [],
      fingerprint: null,
      project_ids: body.rules.projectIds,
      tools: body.rules.tools,
      hosts: body.rules.hosts,
      trusted: body.rules.trusted,
      fill_anywhere: body.rules.fillAnywhere,
      created_at: new Date(),
      updated_at: new Date(),
      last_used_at: null,
    });
    return Promise.resolve({});
  },
}));

vi.mock('./hub.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./hub.ts')>()),
  hubLinkIds: () => Promise.resolve(['link1']),
  hubOffers: () => Promise.resolve({ state: state.hubState, items: state.hubState === 'ok' ? state.offers : [] }),
  revealHub: () =>
    Promise.resolve({ AUTOHUB_WEBSITE_KEY: 'fake-hub-key-Zx81Qp3Lm9wQ', AUTOHUB_URL: 'https://hub.example' }),
}));

const { credentialAccessFor, openForUse } = await import('./broker.ts');

const NAME = 'AH_NEW_HOMELAB_GROUP_SITE_FEED';
const offer = (over: Partial<(typeof state.offers)[number]> = {}) => ({
  hubCredentialId: 'cs_1',
  linkId: 'link1',
  name: NAME,
  type: 'env_set',
  description: 'a website delivery key',
  mask: null,
  linkedAs: null,
  ...over,
});
const services = () =>
  ({ now: () => new Date(), db: {}, config: {}, log: { info: () => undefined } }) as unknown as AppServices;
const session = { id: 's1', projectId: 'p1', ledger: { sessionId: 's1' } } as unknown as AgentSession;
const asks = (answer: 'allow_once' | 'deny') => {
  const cards: string[] = [];
  const ask: CredentialAsk = (target) => {
    cards.push(target);
    return Promise.resolve(answer);
  };
  return { ask, cards };
};
const exec = (ask: CredentialAsk) => ({
  services: services(),
  principal: { userId: 'u1' } as Principal,
  session,
  tool: 'exec' as const,
  host: null,
  detail: 'write the hook config',
  command: { text: 'write the hook config', cwd: null },
  ask,
  signal: new AbortController().signal,
});

beforeEach(() => {
  state.rows = [];
  state.offers = [offer()];
  state.hubState = 'ok';
  state.linked = [];
});

describe('a name the hub shares is usable without linking it by hand', () => {
  it('links it for this project and tool, untrusted, asks the person, then opens it', async () => {
    const { ask, cards } = asks('allow_once');
    const result = await openForUse(exec(ask), [NAME]);
    expect(result.ok).toBe(true);
    expect(cards).toHaveLength(1);
    expect(state.linked).toEqual([
      {
        hubCredentialId: 'cs_1',
        rules: { projectIds: ['p1'], tools: ['exec'], hosts: [], trusted: false, fillAnywhere: false },
      },
    ]);
  });

  it('a declined first use opens nothing, even though it was linked', async () => {
    const result = await openForUse(exec(asks('deny').ask), [NAME]);
    expect(result.ok).toBe(false);
  });

  it('a name the hub does not share, or one already linked, is refused as before and nothing is linked', async () => {
    state.offers = [offer({ name: 'SOMETHING_ELSE' }), offer({ hubCredentialId: 'cs_2', linkedAs: 'c9' })];
    const result = await openForUse(exec(asks('allow_once').ask), [NAME]);
    expect(result.ok).toBe(false);
    expect(state.linked).toEqual([]);
  });

  it('two hubs offering the same name are ambiguous: neither is linked', async () => {
    state.offers = [offer(), offer({ hubCredentialId: 'cs_2', linkId: 'link2' })];
    expect((await openForUse(exec(asks('allow_once').ask), [NAME])).ok).toBe(false);
    expect(state.linked).toEqual([]);
  });

  it('a hub that does not answer, or is not the person’s, links nothing', async () => {
    state.hubState = 'not-yours';
    expect((await openForUse(exec(asks('allow_once').ask), [NAME])).ok).toBe(false);
    expect(state.linked).toEqual([]);
  });

  it('an http use links only the asking host', async () => {
    const { command: _command, ...base } = exec(asks('allow_once').ask);
    const result = await openForUse({ ...base, tool: 'http', host: 'hooks.example.com' }, [NAME]);
    expect(result.ok).toBe(true);
    expect(state.linked[0]?.rules).toMatchObject({ tools: ['http'], hosts: ['hooks.example.com'] });
  });
});

describe('a credential the hub shares is listed, and a refused name says how to get it', () => {
  const list = async () => {
    const access = credentialAccessFor(services(), { userId: 'u1' } as Principal);
    const answer = await access.list(session, new AbortController().signal);
    if (!answer.ok) throw new Error(answer.message);
    return answer.credentials;
  };
  const refusal = async (names: readonly string[]) => {
    const result = await openForUse(exec(asks('allow_once').ask), names);
    if (result.ok) throw new Error('expected a refusal');
    return result.message;
  };

  it('list_credentials names a shared credential that is not linked here yet, without linking it', async () => {
    const listed = await list();
    expect(listed).toEqual([
      expect.objectContaining({ name: NAME, type: 'env_set', source: 'hub', usableHere: true, asksFirstUse: true }),
    ]);
    expect(listed[0]?.sharedNotLinked).toBe(true);
    expect(state.linked).toEqual([]);
  });

  it('a shared credential already linked here is listed once, as the linked one', async () => {
    await openForUse(exec(asks('allow_once').ask), [NAME]);
    state.offers = [offer({ linkedAs: `row-cs_1` })];
    const listed = await list();
    expect(listed.map((item) => [item.name, item.sharedNotLinked ?? false])).toEqual([[NAME, false]]);
  });

  it('a hub that cannot be asked still lists the linked credentials', async () => {
    state.hubState = 'error';
    expect(await list()).toEqual([]);
  });

  it('a name no hub shares is refused saying where the person adds or links it', async () => {
    state.offers = [offer({ name: 'SOMETHING_ELSE' })];
    const message = await refusal([NAME]);
    expect(message).toContain(`${NAME} is not one of your credentials`);
    expect(message).toContain('no linked AutoHUB shares one of that name');
    expect(message).toContain('Settings › Credentials');
  });

  it('a hub that cannot be asked is named as the reason, not "not one of your credentials" alone', async () => {
    state.hubState = 'error';
    const message = await refusal([NAME]);
    expect(message).toContain('AutoHUB could not be asked');
    expect(message).toContain('Settings › Credentials');
  });

  it('two hubs sharing the name: the refusal says so', async () => {
    state.offers = [offer(), offer({ hubCredentialId: 'cs_2', linkId: 'link2' })];
    expect(await refusal([NAME])).toContain('more than one linked AutoHUB shares a credential named');
  });
});
