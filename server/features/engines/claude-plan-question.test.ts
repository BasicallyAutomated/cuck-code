/**
 * A Claude Code session's plan approval and questions (2026-11-28), driven through the run's real permission bridge the way the `claude` binary calls it:
 *
 *  - `AskUserQuestion` becomes a `question` event (its questions, scrubbed) and Claude Code is told at once to end
 *    its turn and wait (`QUESTION_SHOWN`): a permission card could not carry the answers;
 *  - `ExitPlanMode` becomes a permission card carrying the whole plan; Approve lets Claude Code leave plan mode,
 *    Keep planning tells it to stay and wait (`PLAN_NOT_APPROVED`), never the generic "declined this command";
 *  - the relay draws one question card per question, a plan card with Approve / Keep planning only, and calls
 *    `onPlanApproved` (the session leaves Plan) only when the plan was approved.
 *
 * Negative controls: before this, both tools reached the person as a one-line permission card, and an approved plan
 * left the session in Plan (the next message started Claude Code in plan mode again).
 */
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { afterAll, describe, expect, it, vi } from 'vitest';
import type { EngineEvent, EngineHandle, EngineStart, ExternalEnginePort } from '@cuckcode/agent-runtime';
import {
  ClaudeCodeEngine,
  PLAN_NOT_APPROVED,
  PLAN_TOOL,
  QUESTION_SHOWN,
  QUESTION_TOOL,
  planHeadline,
  type SpawnFn,
} from './claude-code.ts';
import { GATE_SERVER, GATE_TOOL } from './permission-bridge.ts';
import { cardFor, questionCardsFor, relayRun } from './relay.ts';

const dirs: string[] = [];
afterAll(async () => {
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

/** A run of the real adapter around a stand-in process that stays up, and the bridge it gave Claude Code. */
async function startRun() {
  const home = await mkdtemp(join(tmpdir(), 'claude-plan-'));
  dirs.push(home);
  let args: readonly string[] = [];
  const fake: SpawnFn = (_command, given, options) => {
    args = given;
    return spawn(process.execPath, ['-e', 'setTimeout(() => {}, 20000)'], {
      ...options,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
  };
  const engine = new ClaudeCodeEngine({
    binary: 'claude',
    signIns: {
      signIn: (accountId) => Promise.resolve({ kind: 'claude-config', accountId, configDir: home, homeDir: home }),
    },
    spawn: fake,
  });
  const request: EngineStart = {
    engine: 'claude-code',
    sessionId: 's1',
    root: home,
    mode: 'plan',
    accountId: 'a1',
    modelId: null,
    ledger: { kind: 'session', sessionId: 's1' } as unknown as EngineStart['ledger'],
    resumeId: null,
  };
  const handle = await engine.start(request, new AbortController().signal);
  const configPath = args[args.indexOf('--mcp-config') + 1] ?? '';
  const config = JSON.parse(await readFile(configPath, 'utf8')) as {
    mcpServers: Record<string, { url: string; headers: Record<string, string> }>;
  };
  const gate = config.mcpServers[GATE_SERVER];
  if (gate === undefined) throw new Error('no gate in the run config');
  const iterator = handle.events[Symbol.asyncIterator]();
  /** What Claude Code's permission-prompt call answers (the gate's JSON text). */
  const ask = async (tool: string, input: unknown): Promise<{ behavior: string; message?: string }> => {
    const res = await fetch(gate.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...gate.headers },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: GATE_TOOL, arguments: { tool_name: tool, input } },
      }),
    });
    const body = (await res.json()) as { result: { content: { text: string }[] } };
    return JSON.parse(body.result.content[0]?.text ?? '{}') as { behavior: string; message?: string };
  };
  /** The next event of a given type. */
  const next = async (type: EngineEvent['type']): Promise<EngineEvent> => {
    for (;;) {
      const step = await iterator.next();
      if (step.done === true) throw new Error(`the run ended before a ${type} event`);
      if (step.value.type === type) return step.value;
    }
  };
  const stop = () => engine.stop(handle, { force: true }).catch(() => undefined);
  return { engine, handle, ask, next, stop };
}

const QUESTIONS = {
  questions: [
    {
      question: 'Which minimap should the HUD use?',
      header: 'Minimap',
      options: [
        { label: 'Canvas 2D', description: 'Cheap, already loaded' },
        { label: 'three.js overlay', description: '' },
      ],
      multiSelect: false,
    },
    {
      question: 'Which tracks need a ghost?',
      header: 'Ghosts',
      options: [{ label: 'All' }, { label: 'Fast' }],
      multiSelect: true,
    },
  ],
};

describe('Claude Code questions through the real bridge', () => {
  it('become a question event and Claude Code is told to end its turn and wait', async () => {
    const run = await startRun();
    try {
      const [answer, event] = await Promise.all([run.ask(QUESTION_TOOL, QUESTIONS), run.next('question')]);
      expect(answer).toEqual({ behavior: 'deny', message: QUESTION_SHOWN });
      expect(event).toMatchObject({
        type: 'question',
        questions: [
          {
            question: 'Which minimap should the HUD use?',
            options: [
              { label: 'Canvas 2D', description: 'Cheap, already loaded' },
              { label: 'three.js overlay', description: null },
            ],
            multiple: false,
          },
          { question: 'Which tracks need a ghost?', multiple: true },
        ],
      });
    } finally {
      await run.stop();
    }
  });
});

describe('a Claude Code plan through the real bridge', () => {
  it('reaches the person whole; Keep planning tells Claude Code to stay in plan mode and wait', async () => {
    const run = await startRun();
    try {
      const plan = '# Refactor plan\n\n1. Move tracks to JSON\n2. One plain GameState';
      const answered = run.ask(PLAN_TOOL, { plan });
      const card = await run.next('permission');
      expect(card).toMatchObject({ type: 'permission', tool: PLAN_TOOL, plan, target: 'Refactor plan' });
      if (card.type !== 'permission') throw new Error('not a permission event');
      await run.engine.answer(run.handle, card.requestId, 'deny');
      expect(await answered).toEqual({ behavior: 'deny', message: PLAN_NOT_APPROVED });
    } finally {
      await run.stop();
    }
  });

  it('Approve lets Claude Code leave plan mode (allowed with its own input)', async () => {
    const run = await startRun();
    try {
      const answered = run.ask(PLAN_TOOL, { plan: '1. do it' });
      const card = await run.next('permission');
      if (card.type !== 'permission') throw new Error('not a permission event');
      await run.engine.answer(run.handle, card.requestId, 'allow_once');
      expect((await answered).behavior).toBe('allow');
    } finally {
      await run.stop();
    }
  });
});

describe('the relay', () => {
  it('draws one question card per question, answerable by the person’s next message', () => {
    const cards = questionCardsFor({
      type: 'question',
      requestId: 'r1',
      questions: [
        {
          question: 'Which minimap?',
          header: 'Minimap',
          options: [{ label: 'Canvas 2D', description: null }],
          multiple: false,
        },
        { question: 'Which tracks?', header: '', options: [], multiple: true },
      ],
    });
    expect(cards.map((card) => [card.id, card.question, card.multiple, card.allowText, card.status])).toEqual([
      ['r1-1', 'Which minimap?', false, true, 'pending'],
      ['r1-2', 'Which tracks?', true, true, 'pending'],
    ]);
    expect(cards[0]?.options).toEqual([{ id: 'o1', label: 'Canvas 2D', description: null, recommended: false }]);
  });

  it('a plan card offers Approve and Keep planning only, and carries the plan', () => {
    const card = cardFor({ type: 'permission', requestId: 'p1', tool: PLAN_TOOL, target: 'Plan', plan: '1. x' }, '/w');
    expect(card).toMatchObject({ options: ['allow_once', 'deny'], plan: '1. x', sessionRule: '' });
    // A plain card keeps "allow for this session" and has no plan.
    const plain = cardFor({ type: 'permission', requestId: 'c1', tool: 'Bash', target: 'npm test' }, '/w');
    expect(plain.options).toContain('allow_session');
    expect(plain.plan).toBeUndefined();
  });

  it('calls onPlanApproved only when the plan was approved', async () => {
    for (const [decision, called] of [
      ['allow_once', true],
      ['deny', false],
    ] as const) {
      const events: EngineEvent[] = [
        { type: 'permission', requestId: 'p1', tool: PLAN_TOOL, target: 'Plan', plan: '1. x' },
        { type: 'ended', reason: 'done', error: null },
      ];
      const port = {
        engine: 'claude-code',
        answer: vi.fn(() => Promise.resolve()),
      } as unknown as ExternalEnginePort;
      const handle = {
        // eslint-disable-next-line @typescript-eslint/require-await -- a stand-in that yields at once
        events: (async function* () {
          for (const event of events) yield event;
        })(),
      } as unknown as EngineHandle;
      const onPlanApproved = vi.fn(() => Promise.resolve());
      await relayRun(port, handle, {
        sink: { text: () => undefined, tool: () => undefined, card: () => undefined },
        decide: () => Promise.resolve(decision),
        costs: { record: () => Promise.resolve() },
        accountId: 'a1',
        billed: false,
        cwd: '/w',
        onPlanApproved,
      });
      expect(onPlanApproved).toHaveBeenCalledTimes(called ? 1 : 0);
    }
  });

  it('a plan card’s one line is its first line without Markdown marks', () => {
    expect(planHeadline('## Plan: tracks\n\n1. JSON')).toBe('Plan: tracks');
    expect(planHeadline('')).toBe('');
  });
});
