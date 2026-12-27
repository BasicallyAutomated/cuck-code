/**
 * The policy as the board's panels read and change it (src/api/contract/fleet-policy.ts): the request becomes a
 * `PolicyChange` (idle fields fall back to the machine's own), and the state becomes `FleetPolicyData`.
 */
import { isAway } from '../../../packages/tool-host/src/protocol/index.ts';
import type { FleetPolicyChangeRequest, FleetPolicyData } from '../../../src/api/contract/index.ts';
import { HttpError } from '../../core/errors.ts';
import { IDLE_REPORT_MAX_AGE_MS } from './idle-policy.ts';
import type { MachineState } from './machine.ts';
import type { FleetPolicy } from './policy-service.ts';
import { BUILT_IN_TAGS } from './tags.ts';
import type { ChangeRule } from './change-rules.ts';
import type { PolicyChange } from './policy.ts';
import { modeCeilingOf, policyOf, reportsOf } from './policy.ts';

/** The request as a change; refuses a machine that is not on the board. */
export function changeOf(
  request: FleetPolicyChangeRequest,
  machines: readonly MachineState[],
  policy: FleetPolicy,
): PolicyChange {
  const { machineId } = request;
  if (machineId !== null && !machines.some((machine) => machine.id === machineId)) {
    throw new HttpError('not_found', 'No such machine.');
  }
  const idle =
    request.idleOnly === undefined && request.minIdleSeconds === undefined
      ? undefined
      : {
          idleOnly: request.idleOnly ?? (machineId === null ? false : policy.machinePolicy(machineId).idle.idleOnly),
          minIdleSeconds:
            request.minIdleSeconds ?? (machineId === null ? 300 : policy.machinePolicy(machineId).idle.minIdleSeconds),
        };
  return {
    machineId,
    ...(request.tags === undefined ? {} : { tags: request.tags }),
    ...(request.features === undefined ? {} : { features: request.features }),
    ...(idle === undefined ? {} : { idle }),
    ...(request.rules === undefined ? {} : { rules: request.rules as readonly ChangeRule[] }),
  };
}

export function policyData(machines: readonly MachineState[], policy: FleetPolicy, at: Date): FleetPolicyData {
  const state = policy.state();
  const used = new Set<string>(BUILT_IN_TAGS);
  const cards = machines.map((machine) => {
    const own = policyOf(state, machine.id);
    for (const tag of own.tags) used.add(tag);
    const { idle, capabilities } = reportsOf(state, machine.id);
    const fresh = idle !== null && at.getTime() - idle.sampledAt <= IDLE_REPORT_MAX_AGE_MS;
    return {
      id: machine.id,
      label: machine.label,
      online: machine.online,
      tags: own.tags,
      idleOnly: own.idle.idleOnly,
      minIdleSeconds: own.idle.minIdleSeconds,
      // Unknown is never away: a missing or stale report answers null, not false.
      away: fresh ? isAway(idle, own.idle.minIdleSeconds) : null,
      capabilities:
        capabilities === null
          ? null
          : {
              os: capabilities.os,
              osVersion: capabilities.osVersion,
              arch: capabilities.arch,
              cores: capabilities.cpu.cores,
              memoryBytes: capabilities.memoryBytes,
              gpus: capabilities.gpus,
            },
      asks: modeCeilingOf(state, machine.id, at) === 'ask',
      features: own.features ?? [],
    };
  });
  for (const rule of state.rules) used.add(rule.tag);
  return { machines: cards, rules: state.rules, knownTags: [...used], generatedAt: at.toISOString() };
}
