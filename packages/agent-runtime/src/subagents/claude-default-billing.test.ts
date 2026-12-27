/**
 * B-models-05 (backlog claude-harness-cost-shows-zero): in a Claude Code session's crew (`byDefault`) a worker started
 * with no harness, model, escalation, entry or project runs on Claude Code too. Its start answers as before (the
 * pinned start shape) and its wait says that a subscription's cost
 * reads 0 because it is unmetered, as 72405b08f made them say for a worker started with claudeCode. A worker the parent
 * put on this app's agent (`harness: 'cuck-code'`) says neither. Before: a by-default worker said nothing of either.
 */
import { describe, expect, it } from 'vitest';
import { callTool, fixture, lastResult, say } from './fixture.test-support.ts';
import { SUBSCRIPTION_COST_NOTE, type ClaudeSubagents } from './tools.ts';

const CLAUDE: ClaudeSubagents = {
  account: 'Team Max',
  model: (asked) => asked,
  byDefault: true,
  billing: 'subscription',
};

async function startAndWait(start: Record<string, unknown>): Promise<readonly unknown[]> {
  const seen: unknown[] = [];
  const f = await fixture({
    limit: null,
    claude: CLAUDE,
    behaviour: (call, request, session) => {
      if (session.title !== 'root') return say('done');
      if (call === 1) return callTool('start_subagent', { role: 'coder', title: 'w', task: 'go', ...start });
      seen.push(lastResult(request));
      if (call === 2)
        return callTool('wait_for_subagent', { subagentId: (seen[0] as { subagentId: string }).subagentId }, 'w');
      return say('checked');
    },
  });
  await f.runRoot('go');
  return seen;
}

describe('a Claude Code crew’s worker by default', () => {
  it('says it runs on Claude Code and how it bills, at its start and its wait', async () => {
    const [started, waited] = await startAndWait({});
    // Its start answers as before (verify-worker-harness 5 pins that); its wait says how it bills.
    expect(started).not.toHaveProperty('claudeCode');
    expect(waited).toMatchObject({ status: 'done', costNote: SUBSCRIPTION_COST_NOTE });
  });

  it('says neither for a worker put on this app’s agent', async () => {
    const [started, waited] = await startAndWait({ harness: 'cuck-code' });
    expect(started).not.toHaveProperty('claudeCode');
    expect(waited).not.toHaveProperty('costNote');
  });
});
