/**
 * D.7 proof through a REAL turn: the app updates itself from one of its own sessions. The engine is the local app
 * (./testing/local-self-child.ts `--real`: server/main.ts's setup, its own sessions module and in-process engine), the
 * model a stand-in vendor (tests/e2e/code.agent-real.vendor.ts) behind the environment's key, the runner the REAL deploy
 * runner over a pretend machine (./testing/fake-self-target.ts), and the canonical repo a real git repo.
 *
 *   the turn      `[S] update yourself`: the model calls `request_deploy`, the desk files the card, the person presses
 *                 it (their press key); the turn goes on, its next model call held
 *   the build     the sessions are not held while the runner builds
 *   the drain     the runner's restart sends SIGTERM: the engine drains (the held call ends, the turn pauses at its next
 *                 step boundary) and the next build's process starts over the same app folder
 *   the hold      that process holds its sessions until the health gate passes: the drained turn makes no model call,
 *                 and a new turn on another session is refused (409)
 *   the outcome   the gate passes: the drained turn resumes (../sessions/module.ts › resumeLocalRuns through the gate)
 *                 and its model reads "[deploy] cc-A → cc-B: live" through the runtime's step-boundary inbox
 *
 * Mutants (../local-gate.ts › DEPLOY_SESSION_MUTANTS), each caught by the check named: startUngated (the hold: the
 * drained turn ran before the gate), heldTurnsAccepted (the hold: a new turn ran). The sweep's own rule
 * (sweepWhileHeld) is proven in ../sessions/sessions-local.test.ts.
 *
 * The late accept (2026-11-30, live apphost the same day): `[L] update yourself` asks and its turn ENDS
 * normally (its model answers, as a real agent does). The card stays pending on the Approvals page; the person
 * presses it then, the runner gets the job, the app restarts with no turn to drain, holds its sessions until the gate
 * passes, and keeps the hand-over and for the session, whose next turn (`[R]`) reads
 * them. Negative control: the old "That turn" rule (../wiring.ts mutant `turnBound`) starts no job for that press.
 */
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import type { ApprovalRequest, CodeSession, CursorPage } from '../../../src/api/contract/index.ts';
import { startStandInVendor, type StandInVendor, type VendorTurn } from '../../../tests/e2e/code.agent-real.vendor.ts';
import { ENV_ACCOUNT_IDS } from '../accounts/env-accounts.ts';
import { LOCAL_USER_ID } from '../auth/local.ts';
import type { DeploySessionMutant } from './local-gate.ts';
import { buildIdOf } from './self-plan-rules.ts';
import { SELF_TARGET } from './testing/fake-self-target.ts';
import { launch, running, type Engine } from './testing/launch.ts';
import {
  answer,
  cardFor,
  clear,
  deployCards,
  freshWorld,
  held,
  jobs,
  settle,
  sleep,
  type World,
} from './testing/self-world.ts';
import type { DeployWiringMutant } from './wiring.ts';

const CHILD = join(import.meta.dirname, 'testing', 'local-self-child.ts');
const LIVE = /\[deploy\] cc-[0-9a-f]{12} → cc-[0-9a-f]{12}: live\./;
const textOf = (turn: VendorTurn): string => [turn.prompt, turn.system, ...turn.resultTexts].join('\n');

/** The model: asks for the update, then steps (one file read each) until it has read the outcome. */
function script(version: () => string) {
  return (turn: VendorTurn) => {
    if (LIVE.test(textOf(turn))) return { text: 'Heard: the update is live.' };
    if (turn.prompt.includes('[N]')) return { text: 'a new turn ran' };
    if (turn.prompt.includes('[R]')) return { text: 'no deploy note was there' };
    // The late accept's turn: it asks, then ends at once (the agent does not keep its turn open for the card).
    if (turn.prompt.includes('[L]'))
      return turn.results === 0
        ? { calls: [{ name: 'request_deploy', args: { target_id: SELF_TARGET, version: version(), why: 'ship it' } }] }
        : { text: 'asked; this turn ends now' };
    if (turn.prompt.includes('[S]') && turn.results === 0)
      return {
        calls: [{ name: 'request_deploy', args: { target_id: SELF_TARGET, version: version(), why: 'ship it' } }],
      };
    if (turn.results > 80) return { text: 'gave up waiting for the outcome' };
    return { calls: [{ name: 'read_file', args: { path: 'nothing-here.txt' } }] };
  };
}

async function ok<T>(engine: Engine, method: string, path: string, body?: unknown): Promise<T> {
  const answered = await engine.call(method, path, body);
  if (answered.status !== 200)
    throw new Error(`${method} ${path}: ${String(answered.status)} ${JSON.stringify(answered.json)}`);
  return answered.json as T;
}

/** Sends one message to a session as the page does; answers the HTTP status (0: no answer). The reply is not read. */
async function send(engine: Engine, sessionId: string, content: string, signal: AbortSignal): Promise<number> {
  const response = await fetch(`http://127.0.0.1:${engine.port}/v1/code/sessions/${sessionId}/messages`, {
    method: 'POST',
    headers: { authorization: `Bearer ${engine.token}`, 'content-type': 'application/json' },
    // Fresh ids per message: a session's second message must not read as a replay of its first.
    body: JSON.stringify({ clientMessageId: randomUUID(), assistantClientMessageId: randomUUID(), content }),
    signal,
  }).catch(() => null);
  if (response === null) return 0;
  void response.body?.cancel().catch(() => undefined);
  return response.status;
}

/** The person at the approvals center: allows every permission prompt a turn files (never a deploy card). */
function allowPrompts(engine: Engine): { stop(): void } {
  const state = { stopped: false };
  void (async () => {
    while (!state.stopped) {
      const page = (await engine.call('GET', '/v1/approvals?state=pending&limit=50').catch(() => null))?.json as
        CursorPage<ApprovalRequest> | undefined;
      for (const prompt of (page?.data ?? []).filter(
        (each) => typeof (each.meta as { permissionRequestId?: unknown } | null)?.permissionRequestId === 'string',
      ))
        await engine
          .call(
            'POST',
            `/v1/approvals/${prompt.id}/decision`,
            { actionId: 'allow_once', argsHash: prompt.argsHash },
            { press: true },
          )
          .catch(() => undefined);
      await sleep(150);
    }
  })();
  return {
    stop() {
      state.stopped = true;
    },
  };
}

/** The notes kept for a session's model (the child's `notes` op: read, left waiting). */
async function notesFor(engine: Engine, sessionId: string): Promise<string[]> {
  const id = randomUUID();
  engine.send({ op: 'notes', id, sessionId });
  return (await engine.line((l) => l['id'] === id))['texts'] as string[];
}

async function until<T>(what: string, probe: () => T | null | Promise<T | null>, ms = 60_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const value = await probe();
    if (value !== null) return value;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(100);
  }
}

/** One update through a real turn; answers what it found wrong. */
async function updateThroughATurn(
  cleanup: (() => Promise<void>)[],
  mutant: DeploySessionMutant | null,
): Promise<string[]> {
  const failures: string[] = [];
  let version = '';
  const vendor: StandInVendor = await startStandInVendor(script(() => version));
  cleanup.push(() => vendor.close());
  const w: World = await freshWorld(cleanup, { OPENAI_API_KEY: 'sk-proof-key', OPENAI_BASE_URL: vendor.baseUrl });
  version = w.git.c1;
  const args = ['--real', ...(mutant === null ? [] : [`--session-mutant=${mutant}`])];
  const a = await launch(CHILD, w.env(buildIdOf(w.git.c0)), args);
  await settle(a, w);
  clear(w);
  await ok(a, 'PUT', '/v1/ai-pools', {
    level: 'person',
    ownerId: LOCAL_USER_ID,
    accountIds: [ENV_ACCOUNT_IDS['openai-compatible']],
    borrowFrom: null,
  });
  await ok(a, 'PUT', '/v1/models/chains', {
    role: 'coder',
    featureKey: null,
    entries: [{ modelId: 'openai/gpt-5-mini', requires: ['tools'] }],
  });
  const project = await ok<{ id: string }>(a, 'POST', '/v1/code/projects', { name: 'Self', source: { kind: 'empty' } });
  const open = () =>
    ok<CodeSession>(a, 'POST', `/v1/code/projects/${project.id}/sessions`, {
      toolHost: 'server',
      permissionMode: 'acceptEdits',
    });
  const asking = await open();
  const other = await open();

  // The turn's second model call (after request_deploy answered) waits until the drain lets it go.
  let letGo: () => void = () => undefined;
  const drained = new Promise<void>((resolve) => (letGo = resolve));
  let heldCall = false;
  vendor.holdWhen((turn) => {
    if (!turn.prompt.includes('[S]') || turn.results !== 1 || heldCall) return null;
    heldCall = true;
    return drained;
  });
  const allowingA = allowPrompts(a);
  const page = new AbortController();
  void send(a, asking.id, '[S] update yourself', page.signal);
  await until('the held model call', () => (heldCall ? true : null)).catch(async (error: unknown) => {
    const approvals = (await a.call('GET', '/v1/approvals?limit=20')).json;
    throw new Error(
      `${String(error)}; the vendor saw ${JSON.stringify(
        vendor.requests.map((r) => ({
          prompt: r.prompt.slice(0, 60),
          results: r.results,
          texts: r.resultTexts,
          deploy: r.tools.includes('request_deploy'),
        })),
      ).slice(0, 2500)}; approvals ${JSON.stringify(approvals).slice(0, 1500)}`,
    );
  });
  const card = await cardFor(a, buildIdOf(w.git.c1), asking.id);
  if (card.preview.kind !== 'self_deploy') failures.push(`the card is ${card.preview.kind}`);

  const restarted = new Promise<Engine>((resolve, reject) => {
    w.target.onRestart(async () => {
      try {
        const gone = a.stop(); // Docker's SIGTERM: the engine drains
        await sleep(300);
        letGo(); // the call in flight ends; the turn pauses at its next step boundary
        await gone;
        resolve(await launch(CHILD, w.env(buildIdOf(w.git.c1)), args));
      } catch (error) {
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  });
  const build = w.target.build();
  const pressed = await answer(a, card, 'approve');
  if (pressed.status !== 200) failures.push(`the person's press answered ${String(pressed.status)}`);
  await build.started;
  if (await held(a)) failures.push('the sessions were held through the build');
  page.abort(); // the page goes away; the turn goes on
  build.release();
  allowingA.stop();
  const next = await restarted;
  const allowingNext = allowPrompts(next);
  const sinceRestart = vendor.requests.length;

  // Held until the gate passes: the drained turn makes no call, and a new turn is refused.
  await sleep(1500);
  if (!(await held(next))) failures.push('the new process ran its sessions before the health gate passed');
  if (vendor.requests.slice(sinceRestart).some((r) => r.prompt.includes('[S]')))
    failures.push('the drained turn ran before the health gate passed');
  const status = await send(next, other.id, '[N] hello', AbortSignal.timeout(20_000));
  if (status !== 409) failures.push(`a new turn while held answered ${String(status)}`);

  w.target.gate.open();
  try {
    await until(
      'the resumed turn reading the outcome',
      () => (vendor.requests.slice(sinceRestart).some((r) => LIVE.test(textOf(r))) ? true : null),
      90_000,
    );
  } catch {
    failures.push(
      `the resumed turn's model never read the outcome; it saw: ${JSON.stringify(
        vendor.requests.slice(sinceRestart).map((r) => r.prompt.slice(0, 120)),
      ).slice(0, 1500)}`,
    );
  }
  if (await held(next)) failures.push('the sessions stayed held after the update went live');
  const ran = await jobs(w);
  if (ran.map((j) => j.status).join(',') !== 'deployed') failures.push(`jobs: ${ran.map((j) => j.status).join(',')}`);
  allowingNext.stop();
  await next.stop();
  return failures;
}

/** The asking turn has ended before the person presses Update; the press still updates the app. Its failures. */
async function lateAcceptThroughATurn(
  cleanup: (() => Promise<void>)[],
  mutant: Extract<DeployWiringMutant, 'turnBound'> | null,
): Promise<string[]> {
  const failures: string[] = [];
  let version = '';
  const vendor: StandInVendor = await startStandInVendor(script(() => version));
  cleanup.push(() => vendor.close());
  const w: World = await freshWorld(cleanup, { OPENAI_API_KEY: 'sk-proof-key', OPENAI_BASE_URL: vendor.baseUrl });
  version = w.git.c1;
  const args = ['--real', ...(mutant === null ? [] : [`--mutant=${mutant}`])];
  const a = await launch(CHILD, w.env(buildIdOf(w.git.c0)), args);
  await settle(a, w);
  clear(w);
  await ok(a, 'PUT', '/v1/ai-pools', {
    level: 'person',
    ownerId: LOCAL_USER_ID,
    accountIds: [ENV_ACCOUNT_IDS['openai-compatible']],
    borrowFrom: null,
  });
  await ok(a, 'PUT', '/v1/models/chains', {
    role: 'coder',
    featureKey: null,
    entries: [{ modelId: 'openai/gpt-5-mini', requires: ['tools'] }],
  });
  const project = await ok<{ id: string }>(a, 'POST', '/v1/code/projects', { name: 'Late', source: { kind: 'empty' } });
  const asking = await ok<CodeSession>(a, 'POST', `/v1/code/projects/${project.id}/sessions`, {
    toolHost: 'server',
    permissionMode: 'acceptEdits',
  });
  const allowingA = allowPrompts(a);
  void send(a, asking.id, '[L] update yourself', AbortSignal.timeout(60_000));
  const card = await cardFor(a, buildIdOf(w.git.c1), asking.id);
  // The turn ends by itself (its model answered after request_deploy), before the person gets to the card.
  await until('the model to end the asking turn', () =>
    vendor.requests.some((r) => r.prompt.includes('[L]') && r.results >= 1) ? true : null,
  );
  await until('the asking turn to end', async () => {
    const session = await ok<CodeSession>(a, 'GET', `/v1/code/sessions/${asking.id}`);
    return session.status === 'running' || session.status === 'waiting' ? null : true;
  });
  await sleep(1000);
  const waiting = (await deployCards(a)).find((c) => c.id === card.id);
  if (waiting?.status !== 'pending')
    failures.push(`once its turn ended the card was ${waiting?.status ?? 'gone'}, not pending`);

  const restarted = new Promise<Engine>((resolve, reject) => {
    w.target.onRestart(async () => {
      try {
        await a.stop(); // Docker's SIGTERM: no turn of the asking session is left to drain
        resolve(await launch(CHILD, w.env(buildIdOf(w.git.c1)), args));
      } catch (error) {
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  });
  const build = w.target.build();
  const pressed = await answer(a, card, 'approve');
  if (pressed.status !== 200) failures.push(`the person's press answered ${String(pressed.status)}`);
  const began = await Promise.race([build.started.then(() => true), sleep(20_000).then(() => false)]);
  allowingA.stop();
  if (!began) {
    failures.push('an accept after the turn ended started no job');
    await a.stop();
    return failures;
  }
  build.release();
  const next = await restarted;
  await sleep(1500);
  if (!(await held(next))) failures.push('the new process ran its sessions before the health gate passed');
  w.target.gate.open();
  // Kept for the session's model: the hand-over (said by the old process) and the outcome (by the new one).
  const kept = await until(
    'the outcome kept for the session that asked',
    async () => {
      const texts = await notesFor(next, asking.id);
      return texts.some((text) => LIVE.test(text)) ? texts : null;
    },
    60_000,
  ).catch(() => null);
  if (kept === null) failures.push('no [deploy] outcome was kept for the session that asked');
  else if (!kept.some((text) => text.includes('accepted after the turn that asked had ended')))
    failures.push(`the hand-over was not kept for the session: ${JSON.stringify(kept).slice(0, 800)}`);
  if (await held(next)) failures.push('the sessions stayed held after the update went live');

  // The session's next turn reads them.
  const since = vendor.requests.length;
  const allowingNext = allowPrompts(next);
  void send(next, asking.id, '[R] what became of the update?', AbortSignal.timeout(30_000));
  try {
    await until('the next turn reading the outcome', () =>
      vendor.requests.slice(since).some((r) => r.prompt.includes('[R]') && LIVE.test(textOf(r))) ? true : null,
    );
  } catch {
    failures.push(
      `the next turn's model never read the outcome; it saw: ${JSON.stringify(
        vendor.requests.slice(since).map((r) => r.prompt.slice(0, 200)),
      ).slice(0, 1500)}`,
    );
  }
  if ((await notesFor(next, asking.id)).length > 0) failures.push('the notes were still waiting after the next turn');
  const ran = await jobs(w);
  if (ran.map((j) => j.status).join(',') !== 'deployed') failures.push(`jobs: ${ran.map((j) => j.status).join(',')}`);
  allowingNext.stop();
  await next.stop();
  return failures;
}

describe('D.7 through a real turn: the app updates itself from one of its own sessions', () => {
  const cleanup: (() => Promise<void>)[] = [];
  afterEach(() => {
    for (const child of running) child.kill('SIGKILL');
    running.clear();
  });
  afterAll(async () => {
    for (const step of cleanup.reverse()) await step();
  }, 60_000);

  it('the asking turn drains at the restart, waits for the gate, resumes and reads the outcome', async () => {
    expect(await updateThroughATurn(cleanup, null)).toEqual([]);
  }, 300_000);

  it('(mutant) startUngated is caught: the drained turn runs before the health gate', async () => {
    const failures = await updateThroughATurn(cleanup, 'startUngated').catch((error: unknown) => [
      `the update broke: ${error instanceof Error ? error.message : String(error)}`,
    ]);
    expect(failures).toContain('the drained turn ran before the health gate passed');
  }, 300_000);

  it('(mutant) heldTurnsAccepted is caught: a new turn runs while held', async () => {
    const failures = await updateThroughATurn(cleanup, 'heldTurnsAccepted').catch((error: unknown) => [
      `the update broke: ${error instanceof Error ? error.message : String(error)}`,
    ]);
    expect(failures.some((f) => f.startsWith('a new turn while held answered'))).toBe(true);
  }, 300_000);

  it('the person presses Update after the asking turn ended: the app updates, and the next turn reads the outcome', async () => {
    expect(await lateAcceptThroughATurn(cleanup, null)).toEqual([]);
  }, 300_000);

  it('(negative control) the old "That turn" rule (turnBound) is caught: the late press starts no job', async () => {
    const failures = await lateAcceptThroughATurn(cleanup, 'turnBound').catch((error: unknown) => [
      `the update broke: ${error instanceof Error ? error.message : String(error)}`,
    ]);
    expect(failures).toContain('an accept after the turn ended started no job');
  }, 300_000);
});
