/** A Claude Code worker in ask/acceptEdits mode does not ask the person again for what they allowed for its parent. */
import { approvalMemory, shapeKey, type AgentSession } from '@cuckcode/agent-runtime';
import { describe, expect, it } from 'vitest';
import type { PermissionRequestPart } from '../../../src/api/contract/index.ts';
import { autoReviewedDecide } from './claude-auto-review.ts';

const clock = { now: () => 0, sleep: () => Promise.resolve() };
const card = (tool: string, target: string): PermissionRequestPart => ({
  type: 'permission_request',
  id: 'c',
  action: 'execute',
  tool,
  target,
  cwd: null,
  sessionRule: tool,
  options: ['allow_once', 'deny'],
  status: 'pending',
  decision: null,
});

function run(opts: { parentId: string | null; mode: string; parentAllows?: 'person' | 'reviewer'; id?: string }) {
  const memory = approvalMemory();
  if (opts.parentAllows !== undefined)
    memory.remember('parent', shapeKey({ tool: 'Bash', target: 'pnpm test' }), opts.parentAllows);
  const session = {
    id: opts.id ?? 'worker',
    parentId: opts.parentId,
    mode: opts.mode,
    ledger: {},
  } as unknown as AgentSession;
  const people: string[] = [];
  const decide = autoReviewedDecide({
    mode: () => Promise.resolve(opts.mode),
    reviewer: null,
    clock,
    session,
    root: '/proj',
    task: 't',
    recent: () => [],
    memory,
    askPerson: (x) => {
      people.push(x.target);
      return Promise.resolve('deny');
    },
  });
  return decide(card('Bash', 'pnpm test')).then((decision) => ({ decision, people }));
}

describe('Claude Code worker inherits the parent person-allows', () => {
  it.each(['ask', 'acceptEdits'])('allows without asking in %s mode', async (mode) => {
    const r = await run({ parentId: 'parent', mode, parentAllows: 'person' });
    expect(r.decision).toBe('allow_once');
    expect(r.people).toEqual([]);
  });
  it('still asks when only the reviewer allowed it for the parent', async () => {
    expect((await run({ parentId: 'parent', mode: 'ask', parentAllows: 'reviewer' })).people).toHaveLength(1);
  });
  it('still asks when the session has no parent link to it', async () => {
    expect((await run({ parentId: 'other', mode: 'ask', parentAllows: 'person' })).people).toHaveLength(1);
  });
  it('a top-level session with no parent is unchanged', async () => {
    expect((await run({ parentId: null, mode: 'ask', id: 'parent', parentAllows: 'person' })).people).toHaveLength(1);
  });
});
