/**
 * The hubs' credentials per link (accounts phase 4b; ../credentials/hub.ts, migration credentials/0003). The real
 * engine with two stand-in hubs paired at once (./testing/two-hubs.ts), each sharing ONE credential id with different
 * names and values (hub API 2.6's two routes, answered here), every capability offered to both:
 *
 *   §1 both hubs' shared credentials are listed, each saying its link (the primary's first)
 *   §2 linking names the hub: B's is kept under B's link, and only B's offer reads as linked; an older client's link
 *      (no hub named) takes the first hub offering the id, the primary's
 *   §3 B's credential's value is asked of hub B only, A's of hub A only
 *   §4 hub A unlinked: B's credential still reveals from B; A's is "not linked any more" and hub B is never asked for
 *      it (before, the primary, B by then, was asked for A's credential id)
 *   §5 two pairings in sequence: hub C pairs after A and gets A's id ('link') back; A's credential stays unusable
 *      (its link was marked unpaired at the unlink) and hub C is never asked for it, though C shares the same id
 *
 * Mutants by hand: the reveal asking the primary link's hub whatever the credential's link (§3, §4 fail); the unlink
 * leaving the credentials' link as it was (§5 fails: hub C is asked for A's credential).
 */
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AppLinkCapability } from '../../../packages/sdk/src/hub/app-link/index.ts';
import type { Credential, CredentialList } from '../../../src/api/contract/index.ts';
import { LOCAL_USER_ID } from '../../core/auth/principal.ts';
import { revealHub } from '../credentials/hub.ts';
import type { CredentialRow } from '../credentials/service.ts';
import { appLinkSeams, resetAppLinkSeams } from './seams.ts';
import { StandInHub } from './testing/stand-in-hub.ts';
import { pairTwoHubs, type TwoHubs } from './testing/two-hubs.ts';

const OFFER: readonly AppLinkCapability[] = ['projects', 'rows', 'sessions', 'api', 'events', 'hubCredentials'];
const SHARED_ID = 'cred-1';
const RULES = { projectIds: null, tools: ['http'], hosts: ['api.example.com'], trusted: true, fillAnywhere: false };
const use = { tool: 'http', host: 'api.example.com', projectId: null, sessionId: null } as const;

/** Hub API 2.6 on a stand-in: one shared credential, its value, and every reveal asked. */
function shareCredential(hub: StandInHub, name: string, value: string): string[] {
  const reveals: string[] = [];
  hub.extraRoutes = ({ method, path, raw, response }) => {
    const send = (body: unknown) => {
      response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(body));
      return Promise.resolve(true);
    };
    if (method === 'POST' && path === '/app/credentials/list')
      return send({
        credentials: [{ credentialId: SHARED_ID, name, type: 'api_key', description: '', mask: value.slice(-4) }],
      });
    if (method === 'POST' && path === '/app/credentials/reveal') {
      const asked = (JSON.parse(raw.toString('utf8')) as { credentialId: string }).credentialId;
      reveals.push(asked);
      return send({ state: 'ok', credentialId: asked, type: 'api_key', fields: { value } });
    }
    return Promise.resolve(false);
  };
  return reveals;
}

describe('the hubs’ credentials per link (accounts phase 4b)', () => {
  let t: TwoHubs;
  let revealsA: string[] = [];
  let revealsB: string[] = [];
  let ofB: Credential;
  let ofA: Credential;
  const VALUE_A = 'value-from-hub-A-0123456789';
  const VALUE_B = 'value-from-hub-B-0123456789';
  const list = async () => (await t.call<CredentialList>('GET', '/v1/credentials')).json;
  const rowOf = async (id: string) =>
    (await sql<CredentialRow>`select * from credentials where id = ${id}`.execute(t.built.services.db)).rows[0];
  const reveal = async (id: string) => {
    const row = await rowOf(id);
    if (row === undefined) throw new Error('no such credential');
    return revealHub(t.built.services, row, use, new AbortController().signal, LOCAL_USER_ID);
  };

  beforeAll(async () => {
    appLinkSeams.primaryOnly = () => new Set();
    t = await pairTwoHubs({
      prefix: 'verify-app-link-many-credentials-',
      offer: OFFER,
      beforePair: ({ hubA, hubB }) => {
        revealsA = shareCredential(hubA, 'A_KEY', VALUE_A);
        revealsB = shareCredential(hubB, 'B_KEY', VALUE_B);
      },
    });
  }, 60_000);
  afterAll(async () => {
    resetAppLinkSeams();
    await t.close();
  });

  it('§1 both hubs’ shared credentials are listed, each saying its link', async () => {
    expect((await t.linkOf(t.idB))?.capabilities).toContain('hubCredentials');
    const { hub } = await list();
    expect(hub.state).toBe('ok');
    expect(hub.items.map((item) => [item.linkId, item.hubCredentialId, item.name])).toEqual([
      [t.idA, SHARED_ID, 'A_KEY'],
      [t.idB, SHARED_ID, 'B_KEY'],
    ]);
  });

  it('§2 linking names the hub; an older client’s link takes the primary’s', async () => {
    const linkedB = await t.call<Credential>('POST', '/v1/credentials/hub', {
      hubCredentialId: SHARED_ID,
      linkId: t.idB,
      name: 'B_KEY',
      rules: RULES,
    });
    expect(linkedB.status, JSON.stringify(linkedB.json)).toBe(200);
    ofB = linkedB.json;
    expect((await rowOf(ofB.id))?.hub_link_id).toBe(t.idB);
    const offers = (await list()).hub.items;
    expect(offers.find((item) => item.linkId === t.idB)?.linkedAs).toBe(ofB.id);
    expect(offers.find((item) => item.linkId === t.idA)?.linkedAs).toBeNull();
    const linkedA = await t.call<Credential>('POST', '/v1/credentials/hub', {
      hubCredentialId: SHARED_ID,
      name: 'A_KEY',
      rules: RULES,
    });
    expect(linkedA.status, JSON.stringify(linkedA.json)).toBe(200);
    ofA = linkedA.json;
    expect((await rowOf(ofA.id))?.hub_link_id).toBe(t.idA);
    // A hub that is not paired: nothing to link.
    expect(
      (
        await t.call('POST', '/v1/credentials/hub', {
          hubCredentialId: SHARED_ID,
          linkId: 'no-such-link',
          rules: RULES,
        })
      ).status,
    ).toBe(404);
  });

  it('§3 each credential’s value is asked of its own hub only', async () => {
    expect(await reveal(ofB.id)).toEqual({ value: VALUE_B });
    expect(revealsB).toEqual([SHARED_ID]);
    expect(revealsA).toEqual([]);
    expect(await reveal(ofA.id)).toEqual({ value: VALUE_A });
    expect(revealsA).toEqual([SHARED_ID]);
    expect(revealsB).toEqual([SHARED_ID]);
  });

  it('§4 hub A unlinked: B’s still reveals from B; A’s is not linked any more, and B is never asked for it', async () => {
    expect((await t.call('DELETE', `/v1/app-links/${t.idA}`)).status).toBe(200);
    expect((await list()).hub.items.map((item) => item.linkId)).toEqual([t.idB]);
    expect(await reveal(ofB.id)).toEqual({ value: VALUE_B });
    expect(revealsB).toHaveLength(2);
    const answer = await reveal(ofA.id);
    expect(answer).toBe('this app is not linked to that AutoHUB any more');
    expect(revealsB).toHaveLength(2);
    expect(revealsA).toHaveLength(1);
  });

  it('§5 a later pairing that gets A’s id back is never asked for A’s credential', async () => {
    expect((await rowOf(ofA.id))?.hub_link_id).toBe('unpaired:link');
    const hubC = new StandInHub({ heartbeatMs: 120, apiVersion: '2.11', capabilities: OFFER });
    await hubC.start();
    try {
      const revealsC = shareCredential(hubC, 'C_KEY', 'value-from-hub-C-0123456789');
      const paired = await t.call<{ linkId: string | null }>('POST', '/v1/app-link/pair', {
        hubUrl: hubC.url,
        code: hubC.issueCode(),
      });
      expect(paired.status, JSON.stringify(paired.json)).toBe(200);
      expect(paired.json.linkId).toBe(t.idA);
      expect(await reveal(ofA.id)).toBe('this app is not linked to that AutoHUB any more');
      expect(revealsC).toEqual([]);
      // B's is still B's.
      expect(await reveal(ofB.id)).toEqual({ value: VALUE_B });
      expect(revealsC).toEqual([]);
      expect((await t.call('DELETE', `/v1/app-links/${t.idA}`)).status).toBe(200);
    } finally {
      await hubC.stop();
    }
  });
});
