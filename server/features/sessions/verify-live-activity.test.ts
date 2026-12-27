/**
 * A running turn is never quiet on screen (2026-11-25, the owner, testing the local Qwen agent). Measured first (./measure-live-activity.test.ts, a slow stand-in, the old code): the reasoning
 * block grew only every ~5 s (80 characters of a model that reasons a few at a time, no line breaks); nothing at all
 * while the model wrote a call's arguments; the command card read "running" for the 20 s the reviewer took to allow
 * it, and that wait ate the command's 30 s foreground grace; nothing said the reviewer or the model was being waited
 * for.
 *
 * Through the real routes (local mode, SQLite) on a REAL socket, a slow stand-in (./live-activity.support.ts): ~3 s of
 * reasoning a few characters at a time, ~1.2 s writing a `run_command` call's arguments, the reviewer (`auto`) taking
 * 1.5 s to allow it, the command running 2 s, then the answer. What the client receives, and when:
 *   T1  the first reasoning arrives within 1 s of the model's first delta, and the block then grows at least every
 *       1.5 s while it reasons;
 *   T2 (`message.activity` writing_tool, its target the command) arrives before the call's card;
 *   T3  the call's card arrives before the command ends, and its command card says `pending` while the reviewer
 *       decides (a `reviewing` activity) and `running` only after;
 *   T4  the status line (src/features/code/state/turn-status.ts, folded over the stream as the page folds it) is never
 *       blank and walks model → thinking → writing → reviewing → starting → running → … → the answer;
 *   T5  the same through the LAN page's forwarder (server/core/lan/forward.ts, the browser asking for compression):
 *       the reasoning still arrives within 1 s (nothing buffers the stream);
 *   T6  a client that does not ask (`liveActivity` absent: an older page) receives no `message.activity` at all.
 * Negative control (N1): with the fold's time rule off (`reasoningSeams.announceMs = ∞`, the fold before 2026-11-25),
 * T1's growth check fails.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { reasoningSeams, REASONING_ANNOUNCE_MS } from '@cuckcode/agent-runtime';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMemoryToolHost } from '../../../packages/tool-host/src/memory/index.ts';
import type { CodeSession, Message, MessagePart } from '../../../src/api/contract/index.ts';
import { turnStatusOf, type LiveActivity, type TurnStatusKind } from '../../../src/features/code/state/turn-status.ts';
import { forwardHttp } from '../../core/lan/forward.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_MODULES } from '../index.ts';
import { setSessionHosting } from './hosting.ts';
import { scriptClock, slowModel, timedStream, type Arrival, type SlowScript } from './live-activity.support.ts';

const SCRIPT: SlowScript = { thinkMs: 3_000, deltaEveryMs: 150, commandSeconds: 2, argsMs: 1_200, reviewMs: 1_500 };

type PartOf<T extends MessagePart['type']> = Extract<MessagePart, { type: T }>;

/** The arrivals of each kind the checks read. */
function parts<T extends MessagePart['type']>(arrivals: readonly Arrival[], type: T) {
  return arrivals.flatMap((arrival) =>
    arrival.event.type === 'message.part' && arrival.event.part.type === type
      ? [{ ...arrival, part: arrival.event.part as PartOf<T> }]
      : [],
  );
}

/** T1: within 1 s of the first delta, then growing at least every 1.5 s until the model's call. */
function expectReasoningLive(arrivals: readonly Arrival[]): void {
  // The first model call's block (its index), while it still grows.
  const all = parts(arrivals, 'thinking');
  const first = all[0]?.event.type === 'message.part' ? all[0].event.index : -1;
  const thinking = all.filter(
    (arrival) =>
      arrival.event.type === 'message.part' && arrival.event.index === first && arrival.part.durationMs === undefined,
  );
  expect(thinking.length).toBeGreaterThan(2);
  expect((thinking[0]?.wall ?? Infinity) - scriptClock.firstDeltaAt).toBeLessThan(1_000);
  for (let at = 1; at < thinking.length; at += 1)
    expect((thinking[at]?.at ?? 0) - (thinking[at - 1]?.at ?? 0), `gap before send ${String(at)}`).toBeLessThan(1_500);
}

/** The status line after each arrival, folded the way the page folds the stream (./../../../src/features/code). */
function statusWalk(arrivals: readonly Arrival[]): TurnStatusKind[] {
  let message: Pick<Message, 'parts' | 'content'> = { parts: [], content: '' };
  let activity: LiveActivity | null = null;
  const walk: TurnStatusKind[] = [];
  for (const { event, wall } of arrivals) {
    if (event.type === 'message.part') {
      const next = [...(message.parts ?? [])];
      next[event.index] = event.part;
      message = { ...message, parts: next };
    } else if (event.type === 'message.delta') message = { ...message, content: message.content + event.delta };
    else if (event.type === 'message.activity')
      activity = event.activity === null ? null : { value: event.activity, receivedAt: wall };
    else continue;
    const waiting = (message.parts ?? []).filter(
      (part) => part.type === 'permission_request' && part.status === 'pending',
    ).length;
    const kind = turnStatusOf({ message, activity, waiting }).kind;
    if (walk.at(-1) !== kind) walk.push(kind);
  }
  return walk;
}

describe('a running turn is never quiet on screen (local mode, a real socket)', () => {
  const TOKEN = randomBytes(24).toString('hex');
  let t: TestServer;
  let root: string;
  let base: string;
  let lan: Server;
  let lanBase: string;
  const session = async (): Promise<CodeSession> => {
    const call = async <T>(url: string, body: unknown): Promise<T> => {
      const response = await t.request('POST', url, { token: TOKEN, body });
      expect(response.statusCode, response.body).toBe(200);
      return response.json<T>();
    };
    const project = await call<{ id: string }>('/v1/code/projects', { name: 'Live', source: { kind: 'empty' } });
    return call<CodeSession>(`/v1/code/projects/${project.id}/sessions`, {
      toolHost: 'server',
      permissionMode: 'auto',
    });
  };
  const turn = async (via: string, liveActivity: boolean, headers: Record<string, string> = {}) => {
    const opened = await session();
    return timedStream(
      `${via}/v1/code/sessions/${opened.id}/messages`,
      TOKEN,
      {
        clientMessageId: randomUUID(),
        assistantClientMessageId: randomUUID(),
        content: 'Sleep a while.',
        ...(liveActivity ? { liveActivity: true } : {}),
      },
      () => undefined,
      headers,
    );
  };

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-live-activity-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root }, LOCAL_MODULES);
    setSessionHosting(t.built.services, {
      model: () => slowModel(SCRIPT),
      toolHost: () => Promise.resolve({ host: createMemoryToolHost({ files: {} }), dispose: () => Promise.resolve() }),
    });
    await t.built.app.listen({ port: 0, host: '127.0.0.1' });
    base = `http://127.0.0.1:${String((t.built.app.server.address() as AddressInfo).port)}`;
    // The LAN page's forwarder in front of the engine, compressing what it may (never an event stream).
    const engine = new URL(base);
    lan = createServer((req, res) => {
      forwardHttp(engine, req, res, req.headers, {}, { compress: true });
    });
    await new Promise<void>((resolve) => lan.listen(0, '127.0.0.1', resolve));
    lanBase = `http://127.0.0.1:${String((lan.address() as AddressInfo).port)}`;
  });
  afterAll(async () => {
    reasoningSeams.announceMs = REASONING_ANNOUNCE_MS;
    setSessionHosting(t.built.services, null);
    await new Promise<void>((resolve) => {
      lan.close(() => {
        resolve();
      });
    });
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  it('T1–T4: reasoning, the call being written, the reviewer, the command and the status line, as they happen', async () => {
    const arrivals = await turn(base, true);
    expect(arrivals.some((arrival) => arrival.event.type === 'message.completed')).toBe(true);
    expectReasoningLive(arrivals);

    const activities = arrivals.flatMap((arrival) =>
      arrival.event.type === 'message.activity' && arrival.event.activity !== null
        ? [{ ...arrival, activity: arrival.event.activity }]
        : [],
    );
    const call = parts(arrivals, 'tool_call').find((arrival) => arrival.part.name === 'run_command');
    const result = parts(arrivals, 'tool_result')[0];
    expect(call).toBeDefined();
    expect(result).toBeDefined();
    // T2: "writing" with its target, before the call's card.
    const writing = activities.find(
      (arrival) =>
        arrival.activity.kind === 'writing_tool' && arrival.activity.target === 'sleep 2 && touch live-activity.out',
    );
    expect(writing).toBeDefined();
    expect(writing?.at ?? Infinity).toBeLessThanOrEqual(call?.at ?? 0);
    // ...and said from the call's first piece on, while its arguments still stream.
    const began = activities.find((arrival) => arrival.activity.kind === 'writing_tool');
    expect((call?.at ?? 0) - (began?.at ?? Infinity)).toBeGreaterThan(SCRIPT.argsMs / 2);
    // T3: the card before the command ends; pending while the reviewer decides, running after.
    expect((result?.at ?? 0) - (call?.at ?? Infinity)).toBeGreaterThan(SCRIPT.commandSeconds * 1000 - 500);
    const commands = parts(arrivals, 'command');
    const pending = commands.find((arrival) => arrival.part.status === 'pending');
    const running = commands.find((arrival) => arrival.part.status === 'running');
    const reviewing = activities.find((arrival) => arrival.activity.kind === 'reviewing');
    expect(pending).toBeDefined();
    expect(reviewing).toBeDefined();
    expect(pending?.at ?? Infinity).toBeLessThanOrEqual(reviewing?.at ?? 0);
    expect(reviewing?.at ?? Infinity).toBeLessThan(running?.at ?? 0);
    expect((running?.at ?? 0) - (pending?.at ?? Infinity)).toBeGreaterThan(SCRIPT.reviewMs - 300);
    // The command ran its whole 2 s in the foreground (the review did not eat its grace).
    expect(JSON.stringify(result?.part)).not.toContain('still_running');
    // T4: the status line walks the turn, never blank.
    const walk = statusWalk(arrivals);
    const order: TurnStatusKind[] = ['thinking', 'writing', 'reviewing', 'running', 'answering'];
    let from = 0;
    for (const kind of order) {
      const at = walk.indexOf(kind, from);
      expect(at, `"${kind}" after ${walk.slice(0, from).join(' → ')} in ${walk.join(' → ')}`).toBeGreaterThanOrEqual(
        from,
      );
      from = at + 1;
    }
    expect(walk.includes('starting')).toBe(true);
  });

  it('T5: through the LAN page forwarder (compression asked for), the reasoning still arrives at once', async () => {
    const arrivals = await turn(lanBase, true, { 'accept-encoding': 'br, gzip' });
    expect(arrivals.some((arrival) => arrival.event.type === 'message.completed')).toBe(true);
    expectReasoningLive(arrivals);
  });

  it('T6: a client that does not ask receives no activity (an older page refuses an event it does not know)', async () => {
    const arrivals = await turn(base, false);
    expect(arrivals.some((arrival) => arrival.event.type === 'message.completed')).toBe(true);
    expect(arrivals.filter((arrival) => arrival.event.type === 'message.activity')).toEqual([]);
  });

  it('N1 (negative control): with the fold before 2026-11-25 (no time rule) the reasoning sits still', async () => {
    reasoningSeams.announceMs = Number.POSITIVE_INFINITY;
    try {
      const arrivals = await turn(base, true);
      expect(() => {
        expectReasoningLive(arrivals);
      }).toThrow();
    } finally {
      reasoningSeams.announceMs = REASONING_ANNOUNCE_MS;
    }
  });
});
