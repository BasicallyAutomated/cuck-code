/** The agent's `withdraw_deploy_request` tool: present only when the host can withdraw, scoped to the calling session. */
import { describe, expect, it } from 'vitest';
import { createDeployToolSet, type AgentToolContext, type DeployAccess } from '@cuckcode/agent-runtime/tools';

const base: DeployAccess = {
  targets: () => Promise.resolve([]),
  job: () => Promise.resolve('not_found'),
  request: () => Promise.resolve({ status: 'refused', reason: 'no' }),
};
const context = { session: { id: 'session-1' }, signal: new AbortController().signal } as unknown as AgentToolContext;
const toolsOf = (access: DeployAccess) =>
  createDeployToolSet(access).create({ ports: {} as never, jsonSchemaOf: () => ({}) });

describe('withdraw_deploy_request', () => {
  it('is offered only when the host can withdraw', () => {
    expect(toolsOf(base).some((t) => t.name === 'withdraw_deploy_request')).toBe(false);
    const withdraw: DeployAccess = { ...base, withdraw: () => Promise.resolve({ status: 'not_found' }) };
    expect(toolsOf(withdraw).some((t) => t.name === 'withdraw_deploy_request')).toBe(true);
  });

  it('withdraws as the calling session and says so; another card answers as a gap', async () => {
    const seen: unknown[] = [];
    const tool = toolsOf({
      ...base,
      withdraw: (r) => {
        seen.push(r);
        return Promise.resolve(
          r.approvalId === 'deploy-1' ? { status: 'withdrawn', approvalId: 'deploy-1' } : { status: 'not_found' },
        );
      },
    }).find((t) => t.name === 'withdraw_deploy_request');
    expect(await tool?.execute(context, { approval_id: 'deploy-1' })).toEqual({
      ok: true,
      value: { status: 'withdrawn', approvalId: 'deploy-1' },
    });
    expect(await tool?.execute(context, { approval_id: 'deploy-zzzz' })).toMatchObject({ ok: false, reason: 'gap' });
    expect(seen[0]).toEqual({ sessionId: 'session-1', approvalId: 'deploy-1' });
  });
});
