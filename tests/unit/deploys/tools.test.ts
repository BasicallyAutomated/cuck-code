/**
 * The agent's deploy tools (packages/agent-runtime/src/tools/deploys): two reads, and a request that only parks an
 * approval — it never reaches the runner itself, refuses the runner's own tags, and says "unreachable" rather than
 * "no targets" when the runner does not answer.
 */
import { describe, expect, it } from 'vitest';
import {
  createDeployToolSet,
  type AgentToolContext,
  type AnyAgentTool,
  type DeployAccess,
} from '@cuckcode/agent-runtime/tools';

function tools(access: DeployAccess): Map<string, AnyAgentTool> {
  const set = createDeployToolSet(access).create({ ports: {} as never, jsonSchemaOf: () => ({}) });
  return new Map(set.map((tool) => [tool.name, tool]));
}

const context = {
  session: { id: 'session-1' },
  signal: new AbortController().signal,
  emitPart: () => undefined,
} as unknown as AgentToolContext;

async function call(tool: AnyAgentTool | undefined, input: unknown): Promise<unknown> {
  if (tool === undefined) throw new Error('no tool');
  const parsed = await tool.input['~standard'].validate(input);
  if ('issues' in parsed && parsed.issues !== undefined) return { invalid: parsed.issues.map((i) => i.message) };
  return tool.execute(context, (parsed as { value: unknown }).value);
}

describe('deploy tools', () => {
  it('lists the reads as read-only and the request as a non-read that only parks an approval', async () => {
    const requests: unknown[] = [];
    const t = tools({
      targets: () => Promise.resolve([]),
      job: () => Promise.resolve('not_found'),
      request: (request) => {
        requests.push(request);
        return Promise.resolve({
          status: 'awaiting_approval',
          approvalId: 'appr-1',
          reversible: false,
          notReversibleBecause: ['post-push backfill'],
        });
      },
    });
    expect(t.get('list_deploy_targets')?.readOnly).toBe(true);
    expect(t.get('get_deploy_job')?.readOnly).toBe(true);
    expect(t.get('request_deploy')?.readOnly).toBe(false);
    expect(t.get('request_deploy')?.description).toMatch(/IT DOES NOT DEPLOY/);
    const answer = await call(t.get('request_deploy'), {
      target_id: 'app',
      version: 'v2',
      why: 'ships the new board',
      post_push_writing_data: ['backfill'],
    });
    expect(answer).toEqual({
      ok: true,
      value: {
        status: 'awaiting_approval',
        approvalId: 'appr-1',
        reversible: false,
        notReversibleBecause: ['post-push backfill'],
      },
    });
    expect(requests).toEqual([
      {
        sessionId: 'session-1',
        targetId: 'app',
        version: 'v2',
        why: 'ships the new board',
        postPush: [{ name: 'backfill', writesData: true }],
      },
    ]);
  });

  it("refuses the runner's own tags and malformed names before asking anyone", async () => {
    let asked = 0;
    const t = tools({
      targets: () => Promise.resolve([]),
      job: () => Promise.resolve('not_found'),
      request: () => {
        asked += 1;
        return Promise.resolve({ status: 'refused', reason: 'no' });
      },
    });
    for (const version of ['latest', 'rollback', '-x']) {
      expect(await call(t.get('request_deploy'), { target_id: 'app', version, why: 'x' })).toMatchObject({
        ok: false,
        reason: 'invalid',
      });
    }
    expect(await call(t.get('request_deploy'), { target_id: 'App!', version: 'v2', why: 'x' })).toMatchObject({
      ok: false,
    });
    expect(
      await call(t.get('request_deploy'), { target_id: 'app', version: 'v2', why: 'x', command: 'rm -rf /' }),
    ).toHaveProperty('invalid');
    expect(asked).toBe(0);
  });

  it('says the runner is unreachable instead of answering "none"', async () => {
    const t = tools({
      targets: () => Promise.resolve(null),
      job: () => Promise.resolve('unreachable'),
      request: () => Promise.resolve({ status: 'refused', reason: 'no' }),
    });
    expect(await call(t.get('list_deploy_targets'), {})).toMatchObject({
      ok: false,
      reason: 'gap',
      message: expect.stringMatching(/cannot be reached/) as string,
    });
    expect(await call(t.get('get_deploy_job'), { job_id: '00000000-0000-4000-8000-000000000001' })).toMatchObject({
      ok: false,
      reason: 'gap',
    });
  });
});
