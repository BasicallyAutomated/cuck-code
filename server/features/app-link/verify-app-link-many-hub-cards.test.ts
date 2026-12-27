/**
 * Hub tools, staged publishes and their cards per link (accounts phase 4b; ./hub-tools/). The real engine with two
 * stand-in hubs paired at once (./testing/two-hubs.ts), each answering hub API 2.3 (./testing/hub-tools-hub.ts), and
 * every capability offered to both (`appLinkSeams.primaryOnly`: none). A session hub B started (its turn recorded
 * under B's link) acts for B; a session of this app's own acts for the primary (A):
 *
 *   §1 hub B is offered hubTools and stagedPublish like hub A
 *   §2 B's session's tool call goes to hub B only, its card kept under B; the app's own session's goes to A
 *   §3 the person's press on B's card is relayed to hub B only
 *   §4 hub A's decision naming B's card changes nothing; hub B's moves it
 *   §5 an id hub A names that B's card holds is never shown in its place (and B's card is left as it was)
 *   §6 a new stream reads again only its own link's open cards (A's reconnect asks A nothing of B's card)
 *   §7 B's session's staged publish is staged at hub B, its card under B, and its Publish press goes to B
 *   §8 a card's page address is joined onto its own hub's address
 *
 * Mutants by hand, each caught: the session's link ignored (the primary's used: §2, §7), a decision from any hub
 * moving the card (§4), the open cards read for every link (§6).
 */
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AppLinkCapability } from '../../../packages/sdk/src/hub/app-link/index.ts';
import type { CodeProject, HubApprovalPart, HubPublishPart } from '../../../src/api/contract/index.ts';
import { autohubAccessFor } from './hub-tools/access.ts';
import { cardById, publishCard, saveCard } from './hub-tools/cards.ts';
import { decideApproval, decidePublish } from './hub-tools/decide.ts';
import { onHub } from './hub-tools/page-url.ts';
import { recordTurn } from './ops/store.ts';
import { appLinkSeams, resetAppLinkSeams } from './seams.ts';
import { HubToolsHub } from './testing/hub-tools-hub.ts';
import { TransfersHub } from './testing/transfers-hub.ts';
import { pairTwoHubs, until, type TwoHubs } from './testing/two-hubs.ts';
import { resetTransferSeams, transferSeams } from './transfers/seams.ts';

const OFFER: readonly AppLinkCapability[] = [
  'projects',
  'rows',
  'transfers',
  'sessions',
  'api',
  'events',
  'hubTools',
  'stagedPublish',
];
const WRITE = 'propose_task_changes';

describe('hub tools, staged publishes and their cards per link (accounts phase 4b)', () => {
  let t: TwoHubs;
  let toolsA: HubToolsHub;
  let toolsB: HubToolsHub;
  let txA: TransfersHub;
  let project: CodeProject;
  const sessionB = randomUUID();
  const ownSession = randomUUID();
  const signal = new AbortController().signal;
  const access = () => autohubAccessFor(t.built.services);
  const sessionOf = (id: string) => ({ id, projectId: project.id }) as never;
  const cardLink = async (id: string) =>
    (
      await sql<{ link_id: string }>`select link_id from app_link_hub_cards where id = ${id}`.execute(
        t.built.services.db,
      )
    ).rows[0]?.link_id;
  const named = (hub: HubToolsHub, text: string) => hub.calls.some((call) => JSON.stringify(call).includes(text));
  const propose = async (session: string, input: Readonly<Record<string, unknown>>) => {
    const answer = await access().call(sessionOf(session), { name: WRITE, input }, signal);
    if (!answer.ok) throw new Error(`refused: ${answer.code}`);
    return answer.value.card as HubApprovalPart;
  };

  beforeAll(async () => {
    appLinkSeams.primaryOnly = () => new Set();
    t = await pairTwoHubs({
      prefix: 'verify-app-link-many-hub-cards-',
      offer: OFFER,
      beforePair: ({ hubA, hubB, dir }) => {
        txA = new TransfersHub(hubA, join(dir, 'tx-a'));
        const txB = new TransfersHub(hubB, join(dir, 'tx-b'));
        toolsA = new HubToolsHub(hubA, txA, join(dir, 'tools-a'));
        toolsB = new HubToolsHub(hubB, txB, join(dir, 'tools-b'));
      },
    });
    project = (await t.call<CodeProject>('POST', '/v1/code/projects', { name: 'Site', source: { kind: 'empty' } }))
      .json;
    // Hub B started a turn of this session: its tools are B's.
    await recordTurn(
      t.built.services.db,
      { runKey: randomUUID(), sessionId: sessionB, projectId: project.id },
      new Date(),
      t.idB,
    );
    Object.assign(transferSeams, {
      build: async ({ dir }: { dir: string }) => {
        const out = join(dir, 'dist');
        await mkdir(out, { recursive: true });
        await writeFile(join(out, 'index.html'), '<!doctype html><p>site</p>');
        return { outDir: out };
      },
    });
  }, 60_000);
  afterAll(async () => {
    resetAppLinkSeams();
    resetTransferSeams();
    await t.close();
  });

  it('§1 hub B is offered hub tools and staged publishes like hub A', async () => {
    for (const id of [t.idA, t.idB])
      expect((await t.linkOf(id))?.capabilities).toEqual(expect.arrayContaining(['hubTools', 'stagedPublish']));
  });

  it('§2 B’s session calls hub B only, its card kept under B; the app’s own session calls A', async () => {
    const card = await propose(sessionB, { status: 'done' });
    expect(toolsB.calls.filter((call) => call.path === '/app/hub-tools/call')).toHaveLength(1);
    expect(toolsA.calls.filter((call) => call.path === '/app/hub-tools/call')).toHaveLength(0);
    expect(await cardLink(card.id)).toBe(t.idB);
    expect((await access().list(sessionOf(ownSession), {}, signal)).ok).toBe(true);
    expect(toolsA.calls.filter((call) => call.path === '/app/hub-tools/list')).toHaveLength(1);
    expect(toolsB.calls.filter((call) => call.path === '/app/hub-tools/list')).toHaveLength(0);
  });

  it('§3 the person’s press on B’s card goes to hub B only', async () => {
    const card = await propose(sessionB, { status: 'pressed' });
    const pressed = await decideApproval(t.built.services, card.approvalId, {
      decision: 'approved',
      previewHash: card.previewHash,
    });
    expect(pressed.status).toBe('approved');
    expect(toolsB.calls.some((call) => call.path === `/app/hub-tools/approvals/${card.approvalId}/decide`)).toBe(true);
    expect(named(toolsA, card.approvalId)).toBe(false);
  });

  it('§4 hub A’s decision naming B’s card changes nothing; hub B’s moves it', async () => {
    const card = await propose(sessionB, { status: 'decided at the hub' });
    const state = toolsB.decideAtHub(card.approvalId, 'rejected');
    const notes = async () =>
      (
        await sql<{ n: number }>`select count(*) as n from app_link_hub_notes where card_id = ${card.id}`.execute(
          t.built.services.db,
        )
      ).rows[0]?.n;
    expect(await t.ask(t.hubA, { op: 'hubTools.decided', approval: state })).toMatchObject({ ok: true });
    expect((await cardById(t.built.services.db, card.id))?.status).toBe('waiting');
    // Nor is B's session told anything of it.
    expect(await notes()).toBe(0);
    expect(await t.ask(t.hubB, { op: 'hubTools.decided', approval: state })).toMatchObject({ ok: true });
    expect((await cardById(t.built.services.db, card.id))?.status).toBe('rejected');
    expect(await notes()).toBe(1);
  });

  it('§5 an id hub A names that B’s card holds is never shown in its place', async () => {
    const card = await propose(sessionB, { status: 'held by B' });
    const install = [...t.hubA.installs.keys()][0] ?? '';
    const input = { status: 'A names B’s id' };
    const asB = toolsB.approvals.get(card.approvalId);
    if (asB === undefined) throw new Error('no approval at B');
    toolsA.approvals.set(card.approvalId, {
      ...asB,
      installId: install,
      inputKey: `${install}:${WRITE}:${JSON.stringify(input)}`,
    });
    const answer = await access().call(sessionOf(ownSession), { name: WRITE, input }, signal);
    expect(answer).toMatchObject({ ok: false, code: 'card-of-another-hub' });
    expect(await cardLink(card.id)).toBe(t.idB);
    expect(await cardById(t.built.services.db, card.id)).toEqual(card);
  });

  it('§6 a new stream reads again only its own link’s open cards', async () => {
    const card = await propose(sessionB, { status: 'open across a reconnect' });
    const opened = t.hubA.streamsOpened.length;
    t.hubA.dropStreams();
    await until('A reconnected', () => t.hubA.streamsOpened.length > opened && t.hubA.openStreams === 1);
    const openedB = t.hubB.streamsOpened.length;
    t.hubB.dropStreams();
    await until('B reconnected', () => t.hubB.streamsOpened.length > openedB && t.hubB.openStreams === 1);
    await until('B asked about its open card', () =>
      toolsB.calls.some((call) => call.path === '/app/hub-tools/approvals/status' && named(toolsB, card.approvalId)),
    );
    expect(named(toolsA, card.approvalId)).toBe(false);
  });

  it('§7 B’s session stages at hub B, its card under B, and its Publish press goes to B', async () => {
    const staged = await access().stage(sessionOf(sessionB), { title: 'Site' }, signal);
    if (!staged.ok) throw new Error(`refused: ${staged.code}: ${staged.message}`);
    const card = staged.value.card as HubPublishPart;
    expect(toolsB.staged.has(card.publishId)).toBe(true);
    expect(toolsA.staged.size).toBe(0);
    expect(txA.publishRequests.size).toBe(0);
    expect(await cardLink(card.id)).toBe(t.idB);
    const published = await decidePublish(t.built.services, card.publishId, {
      decision: 'publish',
      zipSha256: card.zipSha256,
    });
    expect(published.status).toBe('published');
    expect(toolsB.confirms).toEqual([card.publishId]);
    expect(toolsA.confirms).toEqual([]);
  }, 60_000);

  it('§8 a card’s page address is joined onto its own hub’s address', async () => {
    const card = {
      ...publishCard(sessionB, project.id, 'Hub B', {
        publishId: randomUUID(),
        state: 'staged',
        title: 'Page',
        organization: { id: 'biz_1', name: 'Example Org' },
        files: 1,
        unpackedBytes: 1,
        zipBytes: 1,
        zipSha256: 'x',
        replaces: null,
        stagedAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
      }),
      status: 'published' as const,
      url: '/p/page',
    };
    expect(await saveCard(t.built.services.db, card, new Date(), t.idB)).toBe(true);
    const shown = (await onHub(t.built.services, Promise.resolve(card))) as HubPublishPart;
    expect(shown.url).toBe(new URL('/p/page', `${t.hubB.url}/`).href);
    expect(shown.url).not.toBe(new URL('/p/page', `${t.hubA.url}/`).href);
  });
});
