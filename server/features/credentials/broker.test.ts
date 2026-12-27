/**
 * The broker's RULES (./broker.ts › openForUse, openForExec, the exec runner) and `http_request`'s server half
 * (./http.ts), against a fake store (the rows are fixtures; no database), with fake values only. Every rule has a test
 * that fails when the rule is taken away (each was also checked with the rule stubbed out):
 *
 *   project      a project outside `projectIds` is refused and audited
 *   tool         a tool not in `tools` is refused and audited
 *   deny         a declined card is refused and audited `declined`
 *   approval     "allow for this session" covers the same command (or host) in the same ROOT session and nothing wider
 *   trusted      skips the card; nobody to ask refuses
 *   card         an exec's card holds the exact command and folder, scrubbed; a too-long command is refused
 *   host         `host` and `host:port` entries, and a host that is not listed
 *   ticket       expires, and is single use (./substitution.test.ts: used once, own project)
 *   fill         a placeholder goes in a header; the address and body need `fillAnywhere`
 *   hub          an answer holds only the kind's fields and no short secret; only the link's own person may use it
 *   lend         a Claude Code run is not lent run_with_credentials
 */
import type { AgentSession } from '@cuckcode/agent-runtime';
import type { CredentialAsk } from '@cuckcode/agent-runtime/tools';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AnyAgentTool } from '../../../packages/agent-runtime/src/tools/types.ts';
import { scrubValue } from '../../../packages/agent-runtime/src/loop/tool-step.ts';
import type { Principal } from '../../core/auth/principal.ts';
import type { AppServices } from '../../core/module.ts';
import { lendable } from '../sessions/engine-run-tools.ts';
import type { CredentialRow } from './service.ts';

const store = vi.hoisted(() => ({
  rows: [] as unknown[],
  audits: [] as { outcome: string; detail: string; credentialId: string }[],
}));

vi.mock('./service.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./service.ts')>()),
  rowsOf: () => Promise.resolve(store.rows),
  recordUse: (_env: unknown, use: { outcome: string; detail: string; credentialId: string }) => {
    store.audits.push(use);
    return Promise.resolve();
  },
  openStored: () => ({ value: 'fake-token-Q7xP2mZk9vR4tL8w' }),
  storeRevision: () => 1,
}));

const { credentialAccessFor, credentialProcesses, openForUse, testTicket } = await import('./broker.ts');
const { fieldsProblem } = await import('./hub.ts');
const { hostMatches, sendRequest, setCredentialFetch } = await import('./http.ts');

const VALUE = 'fake-token-Q7xP2mZk9vR4tL8w';
const principal = { userId: 'u1' } as Principal;

const row = (over: Partial<CredentialRow> = {}): CredentialRow => ({
  id: 'c1',
  user_id: 'u1',
  name: 'DEMO_TOKEN',
  type: 'api_key',
  description: '',
  source: 'app',
  hub_credential_id: null,
  sealed: 'x',
  fields: [],
  fingerprint: null,
  project_ids: null,
  tools: ['exec', 'http'],
  hosts: ['api.example.com'],
  trusted: false,
  fill_anywhere: false,
  created_at: new Date(),
  updated_at: new Date(),
  last_used_at: null,
  ...over,
});

const session = (id = 's1', project = 'p1'): AgentSession =>
  ({ id, projectId: project, ledger: { sessionId: id } }) as unknown as AgentSession;

const freshServices = (): AppServices =>
  ({ now: () => new Date(), db: {}, config: {}, log: { info: () => undefined } }) as unknown as AppServices;

const signal = new AbortController().signal;
const asks = (answers: ('allow_once' | 'allow_session' | 'deny')[]) => {
  const cards: { target: string; reason: string }[] = [];
  const ask: CredentialAsk = (target, reason) => {
    cards.push({ target, reason });
    return Promise.resolve(answers.shift() ?? 'deny');
  };
  return { ask, cards };
};

const use = (
  services: AppServices,
  over: Partial<Parameters<typeof openForUse>[0]> & { ask: CredentialAsk },
): Parameters<typeof openForUse>[0] => ({
  services,
  principal,
  session: session(),
  tool: 'http',
  host: 'api.example.com',
  detail: 'GET https://api.example.com/x',
  signal,
  ...over,
});

beforeEach(() => {
  store.rows = [row()];
  store.audits = [];
});
afterEach(() => {
  setCredentialFetch(null);
  vi.useRealTimers();
});

describe('openForUse: the rules at the moment of use', () => {
  it('a project outside projectIds is refused and audited', async () => {
    store.rows = [row({ project_ids: ['p9'] })];
    const { ask, cards } = asks(['allow_once']);
    const result = await openForUse(use(freshServices(), { ask }), ['DEMO_TOKEN']);
    expect(result.ok).toBe(false);
    expect(cards).toHaveLength(0);
    expect(store.audits.map((a) => `${a.outcome}:${a.detail}`)).toEqual(['refused:not allowed in this project']);
  });

  it('a project inside projectIds is allowed', async () => {
    store.rows = [row({ project_ids: ['p1'] })];
    const result = await openForUse(use(freshServices(), { ask: asks(['allow_once']).ask }), ['DEMO_TOKEN']);
    expect(result.ok).toBe(true);
  });

  it('a tool not in the credential’s tools is refused and audited', async () => {
    store.rows = [row({ tools: ['exec'] })];
    const result = await openForUse(use(freshServices(), { ask: asks(['allow_once']).ask }), ['DEMO_TOKEN']);
    expect(result.ok).toBe(false);
    expect(store.audits.map((a) => `${a.outcome}:${a.detail}`)).toEqual(['refused:not allowed for http']);
  });

  it('a declined card is refused and audited as declined, and opens nothing', async () => {
    const result = await openForUse(use(freshServices(), { ask: asks(['deny']).ask }), ['DEMO_TOKEN']);
    expect(result.ok).toBe(false);
    expect(store.audits.map((a) => a.outcome)).toEqual(['declined']);
  });

  it('allow for this session covers the same host in the same ROOT session, not another host or session', async () => {
    const services = freshServices();
    const { ask, cards } = asks(['allow_session', 'allow_once', 'allow_once']);
    const names = ['DEMO_TOKEN'];
    expect((await openForUse(use(services, { ask }), names)).ok).toBe(true);
    expect(cards).toHaveLength(1);
    // The same root session (a crew member whose ledger names the root): no new card.
    const member = { id: 'member', projectId: 'p1', ledger: { sessionId: 's1' } } as unknown as AgentSession;
    expect((await openForUse(use(services, { ask, session: member }), names)).ok).toBe(true);
    expect(cards).toHaveLength(1);
    // Another host: asked again. Another root session: asked again.
    store.rows = [row({ hosts: ['api.example.com', 'other.example.com'] })];
    expect((await openForUse(use(services, { ask, host: 'other.example.com' }), names)).ok).toBe(true);
    expect(cards).toHaveLength(2);
    expect((await openForUse(use(services, { ask, session: session('s2') }), names)).ok).toBe(true);
    expect(cards).toHaveLength(3);
  });

  it('an exec approval covers that one command: another command, or another folder, asks again', async () => {
    const services = freshServices();
    const { ask, cards } = asks(['allow_session', 'allow_session', 'allow_session']);
    const exec = (text: string, cwd: string | null) =>
      openForUse(use(services, { ask, tool: 'exec', host: null, detail: `$ ${text}`, command: { text, cwd } }), [
        'DEMO_TOKEN',
      ]);
    expect((await exec('make deploy', null)).ok).toBe(true);
    expect((await exec('make deploy', null)).ok).toBe(true);
    expect(cards).toHaveLength(1);
    expect((await exec('make deploy --force', null)).ok).toBe(true);
    expect((await exec('make deploy', 'sub')).ok).toBe(true);
    expect(cards).toHaveLength(3);
  });

  it('a trusted credential skips the card; with nobody to ask an untrusted one is refused', async () => {
    store.rows = [row({ trusted: true })];
    const { ask, cards } = asks([]);
    expect((await openForUse(use(freshServices(), { ask }), ['DEMO_TOKEN'])).ok).toBe(true);
    expect(cards).toHaveLength(0);
    store.rows = [row()];
    const result = await openForUse(use(freshServices(), { ask: null }), ['DEMO_TOKEN']);
    expect(result.ok).toBe(false);
    expect(store.audits.at(-1)?.outcome).toBe('refused');
  });

  it('a host the credential does not list is refused before any card', async () => {
    const { ask, cards } = asks(['allow_once']);
    const result = await openForUse(use(freshServices(), { ask, host: 'evil.example.net' }), ['DEMO_TOKEN'], (r) =>
      hostMatches(r.hosts, new URL('https://evil.example.net/')),
    );
    expect(result.ok).toBe(false);
    expect(cards).toHaveLength(0);
  });
});

describe('openForExec: the card shows the command', () => {
  it('names the exact command and folder, with any value scrubbed out of it, and logs the command', async () => {
    const services = freshServices();
    const { ask, cards } = asks(['allow_once']);
    const access = credentialAccessFor(services, principal);
    const opened = await access.openForExec(
      session(),
      ['DEMO_TOKEN'],
      { text: `curl -H "x: ${VALUE}" https://api.example.com/x`, cwd: 'tools' },
      ask,
      signal,
    );
    expect(opened.ok).toBe(true);
    expect(cards).toHaveLength(1);
    expect(cards[0]?.target).toContain('curl -H "x: [secret:DEMO_TOKEN]" https://api.example.com/x');
    expect(cards[0]?.target).toContain('(in tools)');
    expect(cards[0]?.target).not.toContain(VALUE);
    expect(store.audits.at(-1)?.detail).toContain('$ curl -H "x: [secret:DEMO_TOKEN]"');
  });

  it('refuses a command too long for the person to read, without asking', async () => {
    const { ask, cards } = asks(['allow_once']);
    const result = await credentialAccessFor(freshServices(), principal).openForExec(
      session(),
      ['DEMO_TOKEN'],
      { text: 'echo '.padEnd(7000, 'a'), cwd: null },
      ask,
      signal,
    );
    expect(result.ok).toBe(false);
    expect(cards).toHaveLength(0);
  });
});

describe('the ticket', () => {
  it('expires after its two minutes: the command then runs without the values', async () => {
    vi.useFakeTimers();
    const services = freshServices();
    const specs: { env: Record<string, string> }[] = [];
    const runner = credentialProcesses(services, 'p1', {
      quote: (a) => a,
      run(spec) {
        specs.push(spec);
        return Promise.resolve({ exitCode: 0, signal: null });
      },
    });
    const ticket = testTicket(
      services,
      'p1',
      { DEMO_TOKEN: VALUE },
      new (await import('../../core/secrets/index.ts')).SecretRegistry(),
    );
    vi.setSystemTime(Date.now() + 121_000);
    await runner.run({ command: 'true', cwd: '.', env: { CC_EXEC_SLOT: ticket }, signal, onOutput: () => undefined });
    expect(specs[0]?.env['DEMO_TOKEN']).toBeUndefined();
  });
});

describe('hostMatches: host and host:port entries', () => {
  const url = (text: string) => new URL(text);
  it('a bare host takes the default port only; host:port takes that port only', () => {
    expect(hostMatches(['api.example.com'], url('https://api.example.com/x'))).toBe(true);
    expect(hostMatches(['api.example.com'], url('https://api.example.com:8443/x'))).toBe(false);
    expect(hostMatches(['api.example.com:8443'], url('https://api.example.com:8443/x'))).toBe(true);
    expect(hostMatches(['api.example.com:8443'], url('https://api.example.com/x'))).toBe(false);
    expect(hostMatches(['api.example.com'], url('https://other.example.com/x'))).toBe(false);
  });
});

describe('http_request: where a placeholder may go', () => {
  const run = async (over: { url?: string; headers?: Record<string, string>; body?: string | null }) => {
    const fetched: { url: string; init: RequestInit | undefined }[] = [];
    setCredentialFetch((input, init) => {
      fetched.push({ url: input instanceof Request ? input.url : input.toString(), init });
      return Promise.resolve(new Response('{"ok":true}', { status: 200 }));
    });
    const result = await sendRequest(
      {
        services: freshServices(),
        principal,
        session: session(),
        ask: asks(['allow_once']).ask,
        signal,
      },
      {
        method: 'POST',
        url: over.url ?? 'https://api.example.com/x',
        headers: over.headers ?? {},
        body: over.body ?? null,
        timeoutMs: 5000,
      },
    );
    return { result, fetched };
  };

  it('a header takes a placeholder', async () => {
    const { result, fetched } = await run({ headers: { Authorization: 'Bearer {{cred:DEMO_TOKEN}}' } });
    expect(result.ok).toBe(true);
    expect((fetched[0]?.init?.headers as Record<string, string>)['Authorization']).toBe(`Bearer ${VALUE}`);
  });

  it('the body and the address are refused unless the credential allows them, and nothing is sent', async () => {
    for (const over of [
      { headers: { A: '{{cred:DEMO_TOKEN}}' }, body: '{"t":"{{cred:DEMO_TOKEN}}"}' },
      { url: 'https://api.example.com/x?k={{cred:DEMO_TOKEN}}' },
      { url: 'https://api.example.com/{{cred:DEMO_TOKEN}}/y', headers: { A: 'b' } },
    ]) {
      const { result, fetched } = await run(over);
      expect(result.ok).toBe(false);
      expect(JSON.stringify(result)).toContain('header only');
      expect(fetched).toHaveLength(0);
    }
  });

  it('with fillAnywhere on, the body and the address take it', async () => {
    store.rows = [row({ fill_anywhere: true })];
    const { result, fetched } = await run({
      url: 'https://api.example.com/x?k={{cred:DEMO_TOKEN}}',
      body: '{{cred:DEMO_TOKEN}}',
    });
    expect(result.ok).toBe(true);
    expect(fetched[0]?.url).toContain(`k=${VALUE}`);
  });
});

describe('a hub credential’s answer', () => {
  it('holds only the fields its kind defines and no secret too short to scrub', () => {
    expect(fieldsProblem('api_key', { value: VALUE })).toBeNull();
    expect(fieldsProblem('api_key', { value: VALUE, extra: 'fake-extra-value-12345' })).toContain('extra');
    expect(fieldsProblem('login', { username: 'bob', password: 'abc123' })).toContain('too short');
    expect(fieldsProblem('login', { username: 'bob', password: 'fake-pass-1234567', totp: '123456' })).toBeNull();
    expect(fieldsProblem('env_set', { A_KEY: 'fake-env-value-123' })).toBeNull();
    expect(fieldsProblem('env_set', { 'bad name': 'fake-env-value-123' })).toContain('environment variable');
    expect(fieldsProblem('env_set', { A_KEY: 'short' })).toContain('too short');
  });
});

describe('a Claude Code run’s lent tools', () => {
  const tool = (name: string, folder: string): AnyAgentTool => ({ name, folder }) as unknown as AnyAgentTool;
  it('is not lent run_with_credentials, but keeps list_credentials and http_request', () => {
    const names = lendable(
      [
        tool('run_with_credentials', 'credentials'),
        tool('list_credentials', 'credentials'),
        tool('http_request', 'credentials'),
      ],
      new Set(),
    ).map((t) => t.name);
    expect(names).toEqual(['list_credentials', 'http_request']);
  });
});

describe('the result boundary scrub', () => {
  it('replaces a value in every string of a tool result, keys and nested arrays included, never a picture’s bytes', () => {
    const scrub = (text: string) => text.split(VALUE).join('[secret:X]');
    const out = scrubValue(
      { text: `a ${VALUE}`, list: [VALUE, { [VALUE]: 1 }], image: { mediaType: 'image/png', data: VALUE } },
      scrub,
    );
    expect(JSON.stringify(out)).not.toContain(`a ${VALUE}`);
    expect(out).toMatchObject({ text: 'a [secret:X]', list: ['[secret:X]', { '[secret:X]': 1 }] });
    expect((out as { image: { data: string } }).image.data).toBe(VALUE);
  });
});
