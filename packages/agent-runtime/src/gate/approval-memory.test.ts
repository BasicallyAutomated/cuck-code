/**
 * Backlog test-or-typecheck-failure-cycle (F-ui-behaviour-16): the person's "Allow this kind for the rest of the
 * session" on a parent carries to the workers it starts (and theirs), read-only: a worker's own allow never widens its
 * parent's or a sibling's, and nothing crosses to an unrelated session.
 */
import { describe, expect, it } from 'vitest';
import { decide } from '../gate.ts';
import type { RuntimePorts } from '../ports.ts';
import { CODE_PROFILE } from '../profiles/code.ts';
import { createRuntime } from '../runtime.ts';
import { fakePorts } from '../testing/index.ts';
import type { PermissionDecision } from '@cuckcode/tool-host/protocol';
import type { AgentSession } from '../index.ts';
import { spec as subagentSpec } from '../subagents/fixture.test-support.ts';
import { approvalMemory, type ApprovalMemory } from './approval-memory.ts';

const CEILING = { max: 'bypass', reason: 'keys' } as const;
const spec = (title: string) => subagentSpec({ title, mode: 'ask' });

async function world(): Promise<{
  memory: ApprovalMemory;
  runtime: ReturnType<typeof createRuntime>;
  root: AgentSession;
}> {
  const memory = approvalMemory();
  const ports: RuntimePorts = {
    ...fakePorts({
      model: {
        stream: () => {
          throw new Error('no model in this test');
        },
      },
    }),
    approvals: memory,
  };
  const runtime = createRuntime(ports, CODE_PROFILE, { jsonSchemaOf: () => ({}) });
  const root = await runtime.createSession({ projectId: 'p1', title: 'root', mode: 'ask', ceiling: CEILING });
  return { memory, runtime, root };
}

/** Decides `edit src/a.ts` for a session in `ask`; returns whether the person was asked and the outcome. */
async function edit(
  session: AgentSession,
  memory: ApprovalMemory,
  answer: PermissionDecision = 'allow_once',
): Promise<{ asked: boolean; allowed: boolean }> {
  let asked = false;
  const outcome = await decide(
    'ask',
    'edit',
    {
      session,
      task: 'fix the test',
      recent: [],
      action: { sessionId: session.id, tool: 'edit_file', effect: 'edit', target: 'src/a.ts', sessionRule: null },
      ledger: session.ledger,
    },
    {
      reviewer: null,
      clock: { now: () => 0, sleep: () => Promise.resolve() },
      memory,
      askPerson: () => {
        asked = true;
        return Promise.resolve(answer);
      },
    },
    new AbortController().signal,
  );
  return { asked, allowed: outcome.allowed };
}

describe('session approvals across a crew', () => {
  it("a worker inherits its parent's allow-for-the-session, and a worker of the worker too", async () => {
    const { memory, runtime, root } = await world();
    const worker = await runtime.createSubagent({ parent: root, spec: spec('worker') });
    const grandchild = await runtime.createSubagent({ parent: worker, spec: spec('grandchild') });
    expect(await edit(root, memory, 'allow_session')).toEqual({ asked: true, allowed: true });
    // The grandchild first: its link to the root goes through the worker, which has not asked anything yet.
    expect(await edit(grandchild, memory)).toEqual({ asked: false, allowed: true });
    expect(await edit(worker, memory)).toEqual({ asked: false, allowed: true });
  });

  it("a worker's own allow-for-the-session never widens its parent's or a sibling's", async () => {
    const { memory, runtime, root } = await world();
    const worker = await runtime.createSubagent({ parent: root, spec: spec('worker') });
    const sibling = await runtime.createSubagent({ parent: root, spec: spec('sibling') });
    expect(await edit(worker, memory, 'allow_session')).toEqual({ asked: true, allowed: true });
    expect(await edit(worker, memory)).toEqual({ asked: false, allowed: true });
    expect((await edit(root, memory)).asked).toBe(true);
    expect((await edit(sibling, memory)).asked).toBe(true);
  });

  it('nothing crosses to an unrelated session', async () => {
    const { memory, runtime, root } = await world();
    const other = await runtime.createSession({ projectId: 'p1', title: 'other', mode: 'ask', ceiling: CEILING });
    const otherWorker = await runtime.createSubagent({ parent: other, spec: spec('w') });
    await edit(root, memory, 'allow_session');
    expect((await edit(other, memory)).asked).toBe(true);
    expect((await edit(otherWorker, memory)).asked).toBe(true);
  });

  it('a worker started before this process (no link recorded) still reads its parent by its parentId', async () => {
    const { memory, runtime, root } = await world();
    const worker = await runtime.createSubagent({ parent: root, spec: spec('worker') });
    const fresh = approvalMemory();
    await edit(root, fresh, 'allow_session');
    expect(await edit(worker, fresh)).toEqual({ asked: false, allowed: true });
    expect(memory.allowed(root.id, 'x')).toBeNull();
  });

  it("only the person's allow carries down: the reviewer's earlier allow stays with the session it judged", () => {
    const memory = approvalMemory();
    memory.inherit('w', 'p');
    memory.remember('p', 'k', 'reviewer');
    expect(memory.allowed('w', 'k')).toBeNull();
    memory.remember('p', 'k', 'person');
    expect(memory.allowed('w', 'k')).toBe('person');
    memory.inherit('p', 'w');
    expect(memory.allowed('w', 'other')).toBeNull();
  });
});
