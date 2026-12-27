/** Auto on Claude Code: the runtime's gate answers before a person (screens first, reviewer next, fail closed). */
import { modelReviewer, type AgentSession, type ModelPort, type ReviewerPort } from '@cuckcode/agent-runtime';
import { describe, expect, it } from 'vitest';
import type { PermissionRequestPart } from '../../../src/api/contract/index.ts';
import { autoReviewedDecide } from './claude-auto-review.ts';
import { claudeCodeModelOf, modelRunsOnClaude } from './on-claude-code.ts';

const session = { id: 's1', projectId: 'p', mode: 'auto', ledger: {} } as unknown as AgentSession;
const clock = { now: () => 0, sleep: (ms: number) => new Promise<void>((r) => setTimeout(r, Math.min(ms, 50))) };
const scripted = (text: string | Error): ModelPort =>
  ({
    // eslint-disable-next-line @typescript-eslint/require-await
    async *stream() {
      if (text instanceof Error) throw text;
      yield { type: 'text.delta', text };
    },
  }) as unknown as ModelPort;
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

function run(reviewer: ReviewerPort | null, c: PermissionRequestPart, mode = 'auto', skip = false) {
  const people: string[] = [];
  const decide = autoReviewedDecide({
    mode: () => Promise.resolve(mode),
    reviewer: skip ? null : reviewer,
    clock,
    session,
    root: '/proj',
    task: 'do it',
    recent: () => [],
    askPerson: (x) => {
      people.push(x.target);
      return Promise.resolve('deny');
    },
  });
  return decide(c).then((decision) => ({ decision, people }));
}
const allowing = modelReviewer({ model: scripted('{"verdict":"allow"}') });

describe('Claude Code auto review', () => {
  it('allows ls and an in-project edit with no card', async () => {
    expect((await run(allowing, card('Bash', 'ls'))).people).toEqual([]);
    const edit = await run(allowing, card('Edit', '/proj/src/a.ts'));
    expect(edit.decision).toBe('allow_once');
    expect(edit.people).toEqual([]);
  });
  it('lets the screen escalate rm -rf / to a card', async () => {
    const r = await run(allowing, card('Bash', 'rm -rf /'));
    expect(r.people).toHaveLength(1);
    expect(r.people[0]).toContain('why:');
  });
  it('escalates a reviewer failure', async () => {
    const r = await run(modelReviewer({ model: scripted(new Error('boom')) }), card('Bash', 'npm run build'));
    expect(r.people).toHaveLength(1);
  });
  it('reads need no reviewer; other modes ask as before', async () => {
    expect((await run(null, card('Read', 'src/a.ts'))).people).toEqual([]);
    expect((await run(allowing, card('Bash', 'ls'), 'ask')).people).toHaveLength(1);
  });
  it('a non-Claude model runs natively', () => {
    expect(modelRunsOnClaude('openai/qwen3.8-27b')).toBe(false);
    expect(modelRunsOnClaude('local/qwen')).toBe(false);
    expect(modelRunsOnClaude('anthropic/claude-sonnet-5')).toBe(true);
    expect(modelRunsOnClaude(undefined)).toBe(true);
    expect(claudeCodeModelOf('fireworks/x')).toBeNull();
  });
});
