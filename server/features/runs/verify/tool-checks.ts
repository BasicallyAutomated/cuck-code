/**
 * verify-runs' A4.3 checks: the agent's start_test_run through a real runtime's gate, over the real server's runs
 * (server/features/runs/tool-access.ts) as the stack's signed-in person.
 *
 *   gate    in `auto` an escalating reviewer turns the call into the person's prompt; the person refuses; no run
 *           starts. An allowing reviewer lets it run, and get_test_run reads it back.
 *   lease   with a DENY at Direct on the VM (the owner keeps Sandbox), a Direct role there has no lease: the tool is
 *           refused with why, and no run starts. The rule is removed after.
 */
import { randomUUID } from 'node:crypto';
import { CODE_PROFILE, createRuntime, type ReviewerPort } from '@cuckcode/agent-runtime';
import { createRunsToolSet, type RunsAccess, type ToolSet } from '@cuckcode/agent-runtime/tools';
import { done, fakePorts, scriptedModel } from '@cuckcode/agent-runtime/testing';
import type { MachinesData } from '../../../../src/api/contract/machines.ts';
import type { Principal } from '../../../core/auth/principal.ts';
import { localPrincipal } from '../../auth/local.ts';
import { runsOf } from '../module.ts';
import { runsToolAccess } from '../tool-access.ts';
import type { RunsCheck } from './checks.ts';
import { REMOTE_ROOT, type RunsStack } from './fixture.ts';

export interface ToolMutants {
  /** The tool set the session gets (a mutant may mark the start a read). */
  readonly toolSet?: (access: RunsAccess) => ToolSet;
  /** The host side (a mutant may skip the level check). */
  readonly access?: (stack: RunsStack, principal: Principal) => RunsAccess;
}

/** The stack's one person (L.11: the local identity; the orgs module that enriched a principal is archived). */
export const principalOf = async (stack: RunsStack): Promise<Principal> => ({
  ...(await localPrincipal(stack.stack.server.built.services.db, new Date())),
  sessionId: randomUUID(),
});

async function turn(
  stack: RunsStack,
  input: unknown,
  reviewer: ReviewerPort,
  answer: 'allow_once' | 'deny',
  mutants: ToolMutants,
): Promise<{ readonly asked: readonly (string | null)[]; readonly result: string }> {
  const principal = await principalOf(stack);
  const access = (mutants.access ?? ((s, p) => runsToolAccess(s.stack.server.built.services, p)))(stack, principal);
  const model = scriptedModel([
    [{ type: 'tool_use', id: 't1', name: 'start_test_run', input }, done('tool_use')],
    [done('end_turn')],
  ]);
  const runtime = createRuntime(
    fakePorts({ model, reviewer }),
    { ...CODE_PROFILE, toolFolders: [] },
    {
      jsonSchemaOf: () => ({ type: 'object' }),
      extraToolSets: [(mutants.toolSet ?? createRunsToolSet)(access)],
    },
  );
  const session = await runtime.createSession({
    projectId: stack.stack.project.id,
    title: 'verify-runs',
    mode: 'auto',
    ceiling: { max: 'bypass', reason: 'keys' },
  });
  const asked: (string | null)[] = [];
  const result = await runtime.runTurn(
    session.id,
    'run it',
    {
      emit: () => undefined,
      askPerson: (_request, escalation) => {
        asked.push(escalation);
        return Promise.resolve(answer);
      },
    },
    new AbortController().signal,
  );
  return {
    asked,
    result: JSON.stringify(result.steps.map((step) => (step.kind === 'tool' ? step.outcome : step.kind))),
  };
}

const hubOnly = (marker: string) => ({
  name: 'gate',
  timeout_seconds: 30,
  roles: [{ name: 'probe', command: `echo ok # ${marker}` }],
});

async function runCount(stack: RunsStack): Promise<number> {
  return (await runsOf(stack.stack.server.built.services)).list(stack.stack.project.id).length;
}

export function toolChecks(mutants: ToolMutants = {}): readonly RunsCheck[] {
  return [
    {
      id: 'tool-gate',
      line: 'A4.3',
      claim:
        'start_test_run goes through the reviewer: an escalation the person refuses starts nothing; an allow starts it',
      async run(stack, marker) {
        const before = await runCount(stack);
        const escalate: ReviewerPort = {
          review: () => Promise.resolve({ verdict: 'escalate', reason: 'starts machines' }),
        };
        const refused = await turn(stack, hubOnly(marker), escalate, 'deny', mutants);
        if (refused.asked[0] !== 'starts machines' || (await runCount(stack)) !== before)
          throw new Error(
            `escalated and refused, yet: asked ${JSON.stringify(refused.asked)}, runs ${String(await runCount(stack))} (was ${String(before)})`,
          );
        const allow: ReviewerPort = { review: () => Promise.resolve({ verdict: 'allow' }) };
        const allowed = await turn(stack, hubOnly(marker), allow, 'deny', mutants);
        if (allowed.asked.length !== 0 || (await runCount(stack)) !== before + 1)
          throw new Error(
            `allowed, yet: asked ${JSON.stringify(allowed.asked)}, runs ${String(await runCount(stack))}`,
          );
        const service = await runsOf(stack.stack.server.built.services);
        const newest = service.list(stack.stack.project.id)[0];
        const finished = newest === undefined ? null : await service.settled(newest.id);
        return `escalate+deny: asked once ("starts machines"), 0 runs started; allow: not asked, 1 run started (it ${finished?.state ?? '?'})`;
      },
    },
    {
      id: 'tool-lease',
      line: 'A4.3',
      claim: 'without a lease (the person’s level on the role’s machine) start_test_run is refused and nothing starts',
      async run(stack, marker) {
        // The machine's ceiling (L.11: there are no rules) lowered below the role's level takes the lease away.
        const listed = await stack.api('GET', '/v1/machines');
        const prior = (listed.body as MachinesData).machines.find((m) => m.id === stack.machineId)?.ceiling;
        const lowered = await stack.api('PATCH', `/v1/machines/${stack.machineId}`, { ceiling: 'sandbox' });
        if (lowered.status !== 200) throw new Error(`lowering the ceiling: ${String(lowered.status)}`);
        try {
          const before = await runCount(stack);
          const allow: ReviewerPort = { review: () => Promise.resolve({ verdict: 'allow' }) };
          const input = {
            name: 'lease',
            timeout_seconds: 30,
            roles: [
              {
                name: 'remote',
                command: `echo ok # ${marker}`,
                machine_id: stack.machineId,
                level: 'direct',
                workdir: REMOTE_ROOT,
              },
            ],
          };
          const answer = await turn(stack, input, allow, 'deny', mutants);
          if ((await runCount(stack)) !== before || !answer.result.includes('no lease'))
            throw new Error(
              `a Direct role without the level: runs ${String(await runCount(stack))} (was ${String(before)}); ${answer.result.slice(0, 400)}`,
            );
          return `refused: ${/no lease[^"\\]*/.exec(answer.result)?.[0] ?? ''}; 0 runs started`;
        } finally {
          if (prior !== undefined) await stack.api('PATCH', `/v1/machines/${stack.machineId}`, { ceiling: prior });
        }
      },
    },
  ];
}
