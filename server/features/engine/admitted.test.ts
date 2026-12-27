/**
 * A2b.17: the engine's runtime admits every turn through the memory guard. With a real runtime (scripted model,
 * memory store) and an admission that has room for two agents: a third turn WAITS with its reason and runs once one
 * ends; all three finish; a turn that fails gives its room back; a drain ends a turn still waiting (it never ran).
 */
import {
  createRuntime,
  memoryJournal,
  type Clock,
  type ModelEvent,
  type ModelPort,
  type TurnIo,
} from '@cuckcode/agent-runtime';
import { CODE_PROFILE } from '@cuckcode/agent-runtime/profiles';
import { fakePorts } from '@cuckcode/agent-runtime/testing';
import { describe, expect, it } from 'vitest';
import { createAdmission, type QueuedAgent } from '../../core/memory-guard/index.ts';
import { admittedRuntime, EngineDraining } from './admitted.ts';

const usage = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };
const done: ModelEvent = {
  type: 'done',
  stopReason: 'end_turn',
  modelId: 'scripted',
  tier: 'standard',
  usage,
  hops: [],
};

/** A model that holds each turn open until `open` lets it through (so turns overlap). */
function heldModel() {
  const gates: (() => void)[] = [];
  const model: ModelPort = {
    async *stream() {
      await new Promise<void>((resolve) => gates.push(resolve));
      yield { type: 'text.delta', text: 'ok' };
      yield done;
    },
  };
  return { model, gates };
}

const io: TurnIo = { emit: () => undefined, askPerson: () => Promise.resolve('allow_once') };
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const clock: Clock = {
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

function runtimeWith(model: ModelPort) {
  return createRuntime(fakePorts({ model, clock }), CODE_PROFILE, {
    jsonSchemaOf: () => ({ type: 'object' }),
    journal: memoryJournal(),
  });
}

const session = (runtime: ReturnType<typeof runtimeWith>, title: string) =>
  runtime.createSession({ projectId: 'p', title, mode: 'plan', ceiling: { max: 'acceptEdits', reason: 'keys' } });

describe('the engine admits its turns', () => {
  it('a third turn waits with its reason, then runs; all finish', async () => {
    const { model, gates } = heldModel();
    const admission = createAdmission({
      sample: () =>
        Promise.resolve({ capBytes: null, usedBytes: 0, machine: null, groupPressure: null, machinePressure: null }),
      maxAgents: 2,
      recheckMs: 10,
    });
    const base = runtimeWith(model);
    const waits: QueuedAgent[] = [];
    const runtime = admittedRuntime(base, admission, { onWait: (_id, queued) => waits.push(queued) });
    const ids = await Promise.all(['a', 'b', 'c'].map(async (title) => (await session(base, title)).id));
    const turns = ids.map((id) => runtime.runTurn(id, 'go', io, new AbortController().signal));
    await sleep(60);
    expect(admission.status().running).toBe(2);
    expect(waits.at(-1)?.reason).toEqual({ kind: 'agent_limit', running: 2, limit: 2 });
    expect(gates).toHaveLength(2); // the third turn's model was never called
    for (const open of gates.splice(0)) open();
    await sleep(60);
    for (const open of gates.splice(0)) open();
    const finished = await Promise.all(turns);
    expect(finished.map((turn) => turn.status)).toEqual(['done', 'done', 'done']);
    expect(admission.status()).toMatchObject({ running: 0, queued: [], admitted: 3, held: 1 });
    admission.close();
  });

  it('a failing turn gives its room back; a drain ends a turn that was still waiting', async () => {
    const admission = createAdmission({
      sample: () =>
        Promise.resolve({ capBytes: null, usedBytes: 0, machine: null, groupPressure: null, machinePressure: null }),
      maxAgents: 1,
      recheckMs: 10,
    });
    const { model: idle } = heldModel();
    const runtime = admittedRuntime(runtimeWith(idle), admission);
    // A turn on a session that does not exist fails at once, inside its slot.
    await expect(runtime.runTurn('no-such-session', 'go', io, new AbortController().signal)).rejects.toBeDefined();
    expect(admission.status().running).toBe(0);

    const { model, gates } = heldModel();
    const held = runtimeWith(model);
    const drained = admittedRuntime(held, admission);
    const [first, second] = await Promise.all([session(held, 'one'), session(held, 'two')]);
    const running = drained.runTurn(first.id, 'go', io, new AbortController().signal);
    await sleep(30);
    const waiting = drained.runTurn(second.id, 'go', io, new AbortController().signal);
    await sleep(30);
    const draining = drained.drain();
    await expect(waiting).rejects.toBeInstanceOf(EngineDraining);
    for (const open of gates.splice(0)) open();
    await draining;
    await running;
    expect(admission.status()).toMatchObject({ running: 0, queued: [] });
    admission.close();
  });
});
