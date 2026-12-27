/**
 * The deploy desk's rules over fakes (./desk.ts; L.9: the local rules, the app settings, an app target's protocol). No
 * database. The real runner and engine: ./verify-local-desk.test.ts (SQLite).
 */
import { describe, expect, it } from 'vitest';
import type { JobRecord, JobStatus } from '../../../deploy-runner/src/types.ts';
import { NO_SELF_DEPLOY, SelfDeploy, type SelfDeployAsk, type StartAnswer } from './protocol.ts';
import { localDeployRules } from './access.ts';
import { DeployDesk, type DeployCard } from './desk.ts';
import { DeploySettingsError, NO_DEPLOYS, parseDeploySettings } from './local.ts';
import { memoryStore } from './state.ts';

const RULES = localDeployRules(
  [
    { id: 'cuck', name: 'the app' },
    { id: 'hub', name: 'the paired hub' },
  ],
  'owner',
);

function world(
  options: {
    asker?: string;
    accept?: boolean;
    runAfter?: string | null;
    mutant?: 'cardBypassed' | 'turnBound';
  } = {},
) {
  const starts: SelfDeployAsk[] = [];
  const notices: string[] = [];
  let run: string | null = 'run-1';
  const asked: DeployCard[] = [];
  const desk = new DeployDesk({
    rules: RULES,
    protocol: {
      start(ask): Promise<StartAnswer> {
        starts.push(ask);
        return Promise.resolve({ status: 'started', jobId: 'job-1', coupling: 'target' });
      },
    },
    runner: { jobs: () => Promise.resolve([]), job: () => Promise.resolve('not_found') },
    askerOf: () => ({ userId: options.asker ?? 'owner' }),
    runOf: () => run,
    ask: (card) => {
      asked.push(card);
      if (options.runAfter !== undefined) run = options.runAfter;
      return Promise.resolve(options.accept ?? true);
    },
    notice: (sessionId, text) => {
      notices.push(`${sessionId}: ${text}`);
      return Promise.resolve();
    },
    newId: () => 'id-1',
    ...(options.mutant === undefined ? {} : { mutant: options.mutant }),
  });
  return { desk, starts, notices, asked };
}

const request = (targetId = 'cuck') => ({ sessionId: 's-1', targetId, version: 'v2', why: 'ships v2' });
const signal = new AbortController().signal;

describe('the deploy desk', () => {
  it('files a card, and hands the deploy over only once the person accepts it, as them', async () => {
    const w = world();
    const answer = await w.desk.access.request(request(), signal);
    expect(answer).toMatchObject({ status: 'awaiting_approval', approvalId: 'deploy-id-1', reversible: true });
    await w.desk.idle();
    expect(w.asked).toHaveLength(1);
    expect(w.starts).toHaveLength(1);
    expect(w.starts[0]).toMatchObject({
      targetId: 'cuck',
      version: 'v2',
      sessionId: 's-1',
      unattended: false,
      acceptance: { approvalId: 'deploy-id-1', acceptedBy: 'owner' },
    });
    expect(w.notices[0]).toMatch(/^s-1: Deploy job job-1/);
  });

  it('starts nothing when the person declines the card', async () => {
    const w = world({ accept: false });
    await w.desk.access.request(request(), signal);
    await w.desk.idle();
    expect(w.starts).toEqual([]);
    expect(w.desk.card('deploy-id-1')?.state).toBe('declined');
  });

  // 2026-11-30: an accept works whenever the person gets to it. The turn that asked ending (here: no run is open
  // by the time the person answers, and the tool call's own signal is already aborted) neither ends the card nor stops
  // the deploy; the hand-over is told in the session that asked (kept for its next turn when none runs).
  it('starts the deploy for an accept that arrives after the turn that asked has ended, and tells that session', async () => {
    const w = world({ runAfter: null });
    const answer = await w.desk.access.request(request(), AbortSignal.abort());
    expect(answer).toMatchObject({ status: 'awaiting_approval', approvalId: 'deploy-id-1' });
    await w.desk.idle();
    expect(w.asked).toHaveLength(1);
    expect(w.starts).toHaveLength(1);
    expect(w.starts[0]).toMatchObject({
      targetId: 'cuck',
      version: 'v2',
      sessionId: 's-1',
      acceptance: { approvalId: 'deploy-id-1', acceptedBy: 'owner' },
    });
    expect(w.desk.card('deploy-id-1')?.state).toBe('accepted');
    expect(w.notices).toEqual([
      's-1: Deploy job job-1 (v2 to cuck) is on the deploy runner; its outcome will be posted here.',
    ]);
  });

  it('(negative control) the old "That turn" rule (turnBound) starts nothing for the same late accept', async () => {
    const w = world({ runAfter: null, mutant: 'turnBound' });
    await w.desk.access.request(request(), signal);
    await w.desk.idle();
    expect(w.starts).toEqual([]);
    expect(w.notices).toEqual(['s-1: The deploy of v2 to cuck was not started: the turn that asked has ended.']);
  });

  it('refuses before any card: a person not allowed, or a target the app settings do not name', async () => {
    const stranger = world({ asker: 'someone' });
    expect(await stranger.desk.access.request(request(), signal)).toMatchObject({ status: 'refused' });
    const other = world();
    expect(await other.desk.access.request(request('elsewhere'), signal)).toMatchObject({ status: 'refused' });
    await stranger.desk.idle();
    await other.desk.idle();
    expect([...stranger.asked, ...other.asked, ...stranger.starts, ...other.starts]).toEqual([]);
  });

  it('notes a plan that cannot be undone on the answer', async () => {
    const w = world({ accept: false });
    const answer = await w.desk.access.request({ ...request(), schemaSql: 'DROP TABLE things;' }, signal);
    expect(answer).toMatchObject({ status: 'awaiting_approval', reversible: false });
  });

  it('(negative control) the cardBypassed mutant hands a declined card over', async () => {
    const w = world({ accept: false, mutant: 'cardBypassed' });
    await w.desk.access.request(request(), signal);
    await w.desk.idle();
    expect(w.starts).toHaveLength(1);
  });
});

describe('local mode (L.9)', () => {
  const LOCAL = '00000000-0000-4000-8000-000000000001';
  const rules = localDeployRules([{ id: 'app', name: 'The app' }], LOCAL);

  it('the local person may ask for an app target, with no CUCK_DEPLOY_ASKERS; nobody else, and nothing else', () => {
    expect(rules.mayAsk({ userId: LOCAL }, 'app')).toBeNull();
    expect(rules.coupling('app')).toBe('target');
    expect(rules.mayAsk({ userId: 'someone' }, 'app')).toMatch(/only the person/);
    expect(rules.mayAsk({ userId: LOCAL }, 'elsewhere')).toMatch(/only the app's deploy targets \(app\)/);
    expect(rules.mayAsk(null, 'app')).toMatch(/no person/);
    expect(rules.coupling('elsewhere')).toBe('none');
  });

  it('reads the app settings strictly', () => {
    expect(parseDeploySettings({})).toEqual(NO_DEPLOYS);
    expect(
      parseDeploySettings({
        runner: { url: 'http://build:7421', secretFile: '/etc/cc/hub.secret' },
        targets: [{ id: 'home', name: ' home.example.org ' }, { id: 'site' }],
      }),
    ).toEqual({
      runner: { url: 'http://build:7421', clientId: 'hub', secretFile: '/etc/cc/hub.secret' },
      targets: [
        { id: 'home', name: 'home.example.org' },
        { id: 'site', name: 'site' },
      ],
      self: null,
    });
    // D.7: this app's own deployment, with its defaults (branch main, the code asked for).
    expect(
      parseDeploySettings({
        runner: { url: 'http://build:7421', secretFile: '/etc/cc/hub.secret' },
        self: { targetId: 'cuckcode', name: 'This Cuck Code', repo: '/data/projects/Cuck Code' },
      }).self,
    ).toEqual({
      targetId: 'cuckcode',
      name: 'This Cuck Code',
      repo: '/data/projects/Cuck Code',
      branch: 'main',
      clearanceFile: null,
      requireCode: true,
      buildHost: null,
      buildCaps: null,
    });
    const runner = { url: 'http://x', secretFile: '/s' };
    for (const bad of [
      { self: { targetId: 'cuckcode', repo: '/r' } },
      { runner, self: { targetId: 'cuckcode', repo: 'relative' } },
      { runner, self: { targetId: 'cuckcode', repo: '/r', branch: '--upload-pack=x' } },
      { runner, self: { targetId: 'cuckcode', repo: '/r', clearanceFile: 'relative' } },
      { runner, targets: [{ id: 'cuckcode' }], self: { targetId: 'cuckcode', repo: '/r' } },
      { targets: [{ id: 'app' }] },
      { runner: { url: 'ftp://x', secretFile: '/s' } },
      { runner: { url: 'http://x', secretFile: 'relative' } },
      { runner: { url: 'http://x', secretFile: '/s' }, targets: [{ id: 'Bad Id' }] },
      { runner: { url: 'http://x', secretFile: '/s' }, targets: [{ id: 'app' }, { id: 'app' }] },
      null,
    ])
      expect(() => parseDeploySettings(bad), JSON.stringify(bad)).toThrow(DeploySettingsError);
  });

  it('an app target deploys with the sessions running, and its outcome is posted in the session that asked', async () => {
    const calls: string[] = [];
    const reports: string[] = [];
    let status: JobStatus = 'running';
    const job = (s: JobStatus): JobRecord => ({ id: 'job-1', status: s, reason: null }) as unknown as JobRecord;
    let paused = false;
    const store = memoryStore();
    const protocol = new SelfDeploy({
      runner: {
        submit: () => Promise.resolve(job('running')),
        job: () => Promise.resolve(job(status)),
        findByApproval: () => Promise.resolve(null),
      },
      sessions: {
        pause: () => {
          calls.push('pause');
          paused = true;
          return Promise.resolve();
        },
        resume: () => {
          calls.push('resume');
          paused = false;
          return Promise.resolve();
        },
        paused: () => paused,
      },
      clearance: NO_SELF_DEPLOY,
      store,
      coupling: rules.coupling,
      report: (sessionId, text) => {
        reports.push(`${sessionId}: ${text}`);
        return Promise.resolve();
      },
      sleep: () => {
        status = 'deployed';
        return Promise.resolve();
      },
    });
    const ask: SelfDeployAsk = {
      targetId: 'app',
      version: 'v2',
      plan: {},
      acceptance: { approvalId: 'deploy-1', acceptedBy: LOCAL, acceptedAt: '2026-11-17T10:00:00Z' },
      unattended: false,
      outOfOffice: false,
      sessionId: 's-1',
    };
    expect(await protocol.start(ask)).toEqual({ status: 'started', jobId: 'job-1', coupling: 'target' });
    expect((await protocol.settled())?.outcome).toBe('deployed');
    expect(calls).not.toContain('pause');
    expect(reports).toEqual(['s-1: The deploy of v2 to app passed its health gate and is live.']);
    expect(store.load()?.phase).toBe('settled');
    // A `self` deploy has no clearance in this build, and a target outside the settings is not coupled.
    expect((await NO_SELF_DEPLOY.check()).cleared).toBe(false);
    expect(await protocol.start({ ...ask, targetId: 'elsewhere' })).toMatchObject({ code: 'not_coupled' });
  });

  it('an app target found open at start is followed to its end with the sessions running', async () => {
    const store = memoryStore();
    store.save({
      phase: 'submitted',
      coupling: 'target',
      targetId: 'app',
      version: 'v2',
      approvalId: 'deploy-1',
      sessionId: 's-1',
      jobId: 'job-1',
      holds: false,
      startedAt: '2026-11-17T10:00:00Z',
      outcome: null,
      reason: null,
    });
    const reports: string[] = [];
    let resumed = 0;
    const protocol = new SelfDeploy({
      runner: {
        submit: () => Promise.reject(new Error('not used')),
        job: () => Promise.resolve({ id: 'job-1', status: 'rolled_back', reason: 'gate' } as unknown as JobRecord),
        findByApproval: () => Promise.resolve(null),
      },
      sessions: {
        pause: () => Promise.resolve(),
        resume: () => {
          resumed += 1;
          return Promise.resolve();
        },
        paused: () => false,
      },
      clearance: NO_SELF_DEPLOY,
      store,
      coupling: rules.coupling,
      report: (sessionId, text) => {
        reports.push(`${sessionId}: ${text}`);
        return Promise.resolve();
      },
    });
    expect((await protocol.recover())?.outcome).toBe('rolled_back');
    expect(resumed).toBeGreaterThan(0);
    expect(reports).toEqual(['s-1: The deploy of v2 to app failed its health gate and was rolled back. (gate)']);
    expect(store.load()?.phase).toBe('settled');
  });
});
