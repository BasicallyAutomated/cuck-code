/**
 * verify-app-link-hub-tools (hub API 2.3, the app's half; 2026-11-23). The REAL server, linked
 * to the stand-in hub speaking 2.3 (./testing/hub-tools-hub.ts), a project whose sessions run on Claude Code through the
 * scripted stand-in `claude` (so every call below is a Claude Code run's, through the session's own gate:
 * ../sessions/engine-run-tools.ts lends the `autohub` folder like every other):
 *
 *   §H1 the run is lent the three tools; a READ runs in Ask with no card and answers the hub's data
 *   §H2 a WRITE in Ask parks: no permission card, a `hub_approval` card in the transcript, the value says nothing
 *       changed, and the hub's data did not move; Approve on the card (the person's endpoint) makes it run once;
 *       a stale preview hash is refused; Reject ends another one and nothing changes
 *   §H3 Plan refuses a write before anything is sent (the hub saw no call); a read still runs
 *   §H4 the stage asks in Ask (a permission card), then a `hub_publish` card; nothing is live until Publish, which
 *       publishes it; Discard on another leaves nothing live; Bypass stages without a card and never publishes
 *   §H5 only the person presses: a hub call (`isHubCall`) and another credential's principal are refused, the person
 *       passes; a hub door's decision comes down (`hubTools.decided`), the card follows, the session gets its note
 *   §H6 a 2.2 hub: the link agrees neither capability, no `autohub` tool is made, and a call says why
 *
 * Mutants (each must be caught by its check): Plan's refusal off (§H3), the stage made a read (§H4), the preview hash
 * not bound (§H2), hub calls let through (§H5), any principal let through (§H5), the launch token alone let through
 * (§H5). The presses through the route as a session's Bash would send them, the stage a hub opened LIVE, a stale zip
 * hash and the notes' fence: verify-app-link-hub-tools-press.test.ts.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { HubApprovalPart, HubCard, HubPublishPart } from '../../../src/api/contract/index.ts';
import { createAutohubToolSet } from '../../../packages/agent-runtime/src/tools/autohub/index.ts';
import { personPressHeaders } from '../../core/auth/person-press.ts';
import { LOCAL_SESSION_ID, type Principal } from '../../core/auth/principal.ts';
import { withTurnNotes } from '../sessions/turn-notes.ts';
import { hubCallHeaders } from './hub-calls.ts';
import { autohubAccessFor } from './hub-tools/access.ts';
import { assertPersonPress } from './hub-tools/decide.ts';
import { hubToolsOffer } from './hub-tools/offer.ts';
import { hubCardSeams, resetHubCardSeams } from './hub-tools/seams.ts';
import { resetAppLinkSeams } from './seams.ts';
import { resetTransferSeams } from './transfers/seams.ts';
import * as h from './verify-app-link-hub-tools.support.ts';

const ALL = ['projects', 'sessions', 'rows', 'transfers', 'api', 'events', 'hubTools', 'stagedPublish'] as const;
const WRITE = { name: 'propose_task_changes', input: { task: 't1', status: 'done' } };

describe('verify-app-link-hub-tools (2.3: AutoHUB’s tools, proposals and staged publishes from a session)', () => {
  let w: h.World;

  beforeAll(async () => {
    w = await h.startWorld([...ALL]);
    h.scriptedBuild();
  }, 120_000);
  afterAll(async () => {
    resetAppLinkSeams();
    resetTransferSeams();
    resetHubCardSeams();
    await w.t.close().catch(() => undefined);
    await w.hub.stop();
  });
  afterEach(() => {
    resetHubCardSeams();
  });

  const call = async (session: string, tool: string, args: object) =>
    h.finish(h.send(w, session, `CALL ${tool} ${JSON.stringify(args)}`));
  const cards = (reply: h.Reply) => h.partsOf(reply, 'permission_request');
  const decide = (approval: HubApprovalPart, decision: 'approved' | 'rejected', previewHash = approval.previewHash) =>
    h.api(w, 'POST', `/v1/app-link/hub-cards/approvals/${approval.approvalId}/decide`, { decision, previewHash });
  const pressPublish = (card: HubPublishPart, decision: 'publish' | 'discard') =>
    h.api(w, 'POST', `/v1/app-link/hub-cards/publishes/${card.publishId}/decide`, {
      decision,
      zipSha256: card.zipSha256,
    });

  it('H1: the run is lent the three tools; a read runs in Ask with no card', async () => {
    const session = await h.newSession(w);
    const lent = h.textOf(await h.finish(h.send(w, session, 'TOOLS')));
    for (const name of ['autohub_list_tools', 'autohub_call_tool', 'autohub_stage_front_page'])
      expect(lent).toContain(name);
    const read = await call(session, 'autohub_call_tool', { name: 'search_tasks', input: { query: 'fence' } });
    expect(h.textOf(read)).toContain('Paint the fence');
    expect(h.textOf(read)).toContain('"untrusted":true');
    expect(cards(read)).toEqual([]);
  }, 120_000);

  async function parkAndApprove(): Promise<void> {
    const session = await h.newSession(w);
    const before = w.tools.world.length;
    const parked = await call(session, 'autohub_call_tool', WRITE);
    expect(cards(parked), 'a parked proposal is not a permission card').toEqual([]);
    const [card] = h.partsOf(parked, 'hub_approval') as HubApprovalPart[];
    expect(card?.status).toBe('waiting');
    expect(h.textOf(parked)).toContain('Nothing has changed in AutoHUB');
    expect(w.tools.world.length, 'parking changed the hub').toBe(before);
    if (card === undefined) throw new Error('no card');
    const relayed = w.tools.calls.length;
    const stale = await decide(card, 'approved', 'b'.repeat(64));
    expect(stale.status, 'a stale preview must be refused').toBe(409);
    expect(w.tools.calls.length, 'a press the card never showed left the app').toBe(relayed);
    expect(w.tools.world.length).toBe(before);
    const approved = await decide(card, 'approved');
    expect(approved.status).toBe(200);
    expect((approved.body as HubApprovalPart).status).toBe('approved');
    expect(w.tools.world.length).toBe(before + 1);
    expect((await decide(card, 'approved')).status, 'a card is pressed once').toBe(409);
    expect(w.tools.world.length).toBe(before + 1);
  }

  it('H2: a write parks with a card and changes nothing until Approve; Reject ends another', async () => {
    await parkAndApprove();
    const session = await h.newSession(w);
    const before = w.tools.world.length;
    const parked = await call(session, 'autohub_call_tool', { ...WRITE, input: { task: 't2', status: 'done' } });
    const [card] = h.partsOf(parked, 'hub_approval') as HubApprovalPart[];
    if (card === undefined) throw new Error('no card');
    expect((await decide(card, 'rejected')).status).toBe(200);
    expect(((await h.ok<HubCard>(w, 'GET', `/v1/app-link/hub-cards/${card.id}`)) as HubApprovalPart).status).toBe(
      'rejected',
    );
    expect(w.tools.world.length).toBe(before);
  }, 120_000);

  it('H2 mutant: a preview hash that is not bound is caught', async () => {
    hubCardSeams.bindHash = () => false;
    expect(await h.caught(parkAndApprove)).toBe(true);
  }, 120_000);

  async function planRefuses(): Promise<void> {
    const session = await h.newSession(w);
    await h.ok(w, 'PATCH', `/v1/code/sessions/${session}`, { permissionMode: 'plan' });
    const before = w.tools.calls.filter((c) => c.path === '/app/hub-tools/call').length;
    const refused = await call(session, 'autohub_call_tool', WRITE);
    expect(h.textOf(refused)).toContain('plan-mode');
    expect(h.partsOf(refused, 'hub_approval')).toEqual([]);
    expect(w.tools.calls.filter((c) => c.path === '/app/hub-tools/call').length, 'Plan sent the write').toBe(before);
    const read = await call(session, 'autohub_call_tool', { name: 'search_tasks', input: {} });
    expect(h.textOf(read)).toContain('Paint the fence');
  }

  it('H3: Plan refuses a write before it is sent; a read still runs', planRefuses, 120_000);
  it('H3 mutant: Plan’s refusal off is caught', async () => {
    hubCardSeams.planRefusesWrites = () => false;
    expect(await h.caught(planRefuses)).toBe(true);
  }, 120_000);

  async function stageAsks(): Promise<HubPublishPart> {
    const session = await h.newSession(w);
    const reply = h.send(w, session, `CALL autohub_stage_front_page ${JSON.stringify({ title: 'Garden demo' })}`);
    expect(await h.answerCard(w, reply, session, 'allow_once')).toBe('autohub_stage_front_page');
    await h.finish(reply);
    const [card] = h.partsOf(reply, 'hub_publish') as HubPublishPart[];
    if (card === undefined) throw new Error(`no publish card: ${h.textOf(reply)}`);
    expect(card.status).toBe('staged');
    expect(h.textOf(reply)).toContain('NOT live');
    expect(w.tools.published, 'staging made it live').not.toContain(card.publishId);
    return card;
  }

  it('H4: the stage asks, then Publish makes it live; Discard leaves nothing live; Bypass never publishes', async () => {
    const card = await stageAsks();
    const published = await pressPublish(card, 'publish');
    expect((published.body as HubPublishPart).status).toBe('published');
    expect(w.tools.published).toContain(card.publishId);
    const other = await stageAsks();
    expect(((await pressPublish(other, 'discard')).body as HubPublishPart).status).toBe('discarded');
    expect(w.tools.published).not.toContain(other.publishId);
    const session = await h.newSession(w);
    await h.setBypass(w, session);
    const bypass = await h.sendAsHub(
      w,
      session,
      `CALL autohub_stage_front_page ${JSON.stringify({ title: 'Bypass' })}`,
    );
    expect(cards(bypass), 'Bypass runs the stage without a card').toEqual([]);
    const [staged] = h.partsOf(bypass, 'hub_publish') as HubPublishPart[];
    expect(staged?.status, JSON.stringify(bypass.events).slice(0, 600)).toBe('staged');
    await new Promise((done) => setTimeout(done, 300));
    expect(w.tools.published, 'Bypass pressed Publish').not.toContain(staged?.publishId);
  }, 240_000);

  it('H4 mutant: the stage as a read is caught (it would stage with no card)', async () => {
    hubCardSeams.stageAsksFirst = () => false;
    expect(
      await h.caught(async () => {
        await stageAsks();
      }),
    ).toBe(true);
  }, 120_000);

  const person = (sessionId: string): Principal => ({
    userId: 'u',
    sessionId,
    email: '',
    displayName: '',
    emailVerified: true,
    reauthAt: new Date(),
    org: null,
  });
  function onlyThePerson(): void {
    const window = personPressHeaders();
    expect(() => {
      assertPersonPress(person(LOCAL_SESSION_ID), { headers: { ...hubCallHeaders(), ...window } });
    }).toThrow();
    expect(() => {
      assertPersonPress(person('mcp-connection-1'), { headers: window });
    }).toThrow();
    expect(() => {
      assertPersonPress(person(LOCAL_SESSION_ID), { headers: {} }); // the launch token alone (a session's Bash)
    }).toThrow();
    assertPersonPress(person(LOCAL_SESSION_ID), { headers: window }); // the control: the person's window passes
  }

  it('H5: only the person presses; a hub door’s decision reaches the card and the session’s next turn', async () => {
    onlyThePerson();
    const session = await h.newSession(w);
    const parked = await call(session, 'autohub_call_tool', { ...WRITE, input: { task: 't9' } });
    const [card] = h.partsOf(parked, 'hub_approval') as HubApprovalPart[];
    if (card === undefined) throw new Error('no card');
    const viaHub = await w.t.built.app.inject({
      method: 'POST',
      url: `/v1/app-link/hub-cards/approvals/${card.approvalId}/decide`,
      headers: { authorization: `Bearer ${w.token}`, host: '127.0.0.1', ...hubCallHeaders() },
      payload: { decision: 'approved', previewHash: card.previewHash },
    });
    expect(viaHub.statusCode, 'the hub approved its own proposal').toBe(403);
    const state = w.tools.decideAtHub(card.approvalId, 'approved');
    expect(await w.tools.tellApp({ op: 'hubTools.decided', approval: state })).toMatchObject({ ok: true });
    const seen = await h.ok<HubApprovalPart>(w, 'GET', `/v1/app-link/hub-cards/${card.id}`);
    expect(seen).toMatchObject({ status: 'approved', decidedVia: 'inbox' });
    const next = await withTurnNotes(w.t.built.services, session, 'go on');
    expect(next).toMatch(/^\[AutoHUB\] A proposed change in this session was approved — it ran \(ok\)\./);
    expect(next, 'the hub’s result is fenced as data').toMatch(/<autohub-data untrusted="true">\n[^]*result: Changed/);
    expect(await withTurnNotes(w.t.built.services, session, 'again'), 'a note is said once').toBe('again');
  }, 120_000);

  it('H5 mutants: hub calls, other principals and the token alone let through are caught', () => {
    hubCardSeams.refuseHubCalls = () => false;
    expect(() => {
      onlyThePerson();
    }).toThrow();
    resetHubCardSeams();
    hubCardSeams.personOnly = () => false;
    expect(() => {
      onlyThePerson();
    }).toThrow();
    resetHubCardSeams();
    hubCardSeams.pressBound = () => false;
    expect(() => {
      onlyThePerson();
    }).toThrow();
  });
});

describe('verify-app-link-hub-tools §H6: a 2.2 hub', () => {
  let w: h.World;
  beforeAll(async () => {
    w = await h.startWorld(['projects', 'sessions', 'rows', 'transfers', 'api', 'events']);
  }, 120_000);
  afterAll(async () => {
    resetAppLinkSeams();
    await w.t.close().catch(() => undefined);
    await w.hub.stop();
  });

  it('H6: neither capability agreed: no autohub tool is made, and a call says why', async () => {
    const services = w.t.built.services;
    expect(hubToolsOffer(services)).toEqual({ tools: false, stage: false });
    const set = createAutohubToolSet(autohubAccessFor(services)).create({
      ports: {} as never,
      jsonSchemaOf: () => ({}),
    });
    expect(set).toEqual([]);
    const answer = await autohubAccessFor(services).list(
      { id: 's', projectId: w.project } as never,
      {},
      new AbortController().signal,
    );
    expect(answer).toMatchObject({ ok: false, gap: 'not-agreed' });
    const session = await h.newSession(w);
    expect(h.textOf(await h.finish(h.send(w, session, 'TOOLS')))).not.toContain('autohub_');
  }, 120_000);
});
