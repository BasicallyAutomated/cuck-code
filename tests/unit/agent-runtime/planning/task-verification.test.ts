/**
 * HW.14 (the Sample site review, 2026-11-25: "It's live — try it from any device" after a check from inside the
 * server only): `finish_task` reports a success as VERIFIED only when a check of the verifier's passed (a test) or a
 * check ran in this turn from a machine other than the one the result runs on. Everything else is "unverified", with
 * why. Each rule has its negative control: the same input with the evidence taken away is unverified.
 */
import { describe, expect, it } from 'vitest';
import { verificationOf, type MachineProbe, type VerifierReport } from '@cuckcode/agent-runtime';
import { createPlanningToolSet, type AgentToolContext } from '@cuckcode/agent-runtime/tools';
import { fakePorts, scriptedModel } from '@cuckcode/agent-runtime/testing';
import type { AgentSession, Part, Step } from '@cuckcode/agent-runtime';
import { probesOf } from '../../../../packages/agent-runtime/src/done/probes.ts';

const GREEN: VerifierReport = {
  checksRun: [{ name: 'unit', ok: true }],
  checksSkipped: [],
  changedPaths: [],
  coveredPaths: [],
};
const RED: VerifierReport = { ...GREEN, checksRun: [{ name: 'unit', ok: false }] };
const FROM_ALMA: readonly MachineProbe[] = [{ machine: 'hub-buildbox', command: 'curl -m 10 http://10.20.12.6:3050/' }];

describe('verificationOf', () => {
  it('a passing check is verified by a test; a failing or absent one is not (negative control)', () => {
    expect(verificationOf({ verifier: GREEN })).toMatchObject({ state: 'verified', by: 'test' });
    expect(verificationOf({ verifier: RED })).toMatchObject({ state: 'unverified', by: null });
    expect(verificationOf({ verifier: RED }).reason).toContain('unit failed');
    expect(verificationOf({ verifier: null })).toMatchObject({ state: 'unverified' });
  });

  it('a check from a second machine verifies; from the machine it runs on, or one never run, does not', () => {
    const second = verificationOf({ verifier: null, probes: FROM_ALMA, servedOn: 'local', checkedFrom: 'hub-buildbox' });
    expect(second).toMatchObject({ state: 'verified', by: 'second_machine' });
    expect(second.reason).toContain('curl -m 10');
    // Negative controls: the same claim with the check run on the serving host, or with no check run at all.
    const same = verificationOf({
      verifier: null,
      probes: [{ machine: null, command: 'curl -m 5 http://localhost:3050/' }],
      servedOn: 'local',
      checkedFrom: 'local',
    });
    expect(same).toMatchObject({ state: 'unverified' });
    expect(same.reason).toContain('only from the machine it runs on');
    const claimed = verificationOf({ verifier: null, probes: [], servedOn: 'local', checkedFrom: 'hub-buildbox' });
    expect(claimed).toMatchObject({ state: 'unverified' });
    expect(claimed.reason).toContain('no successful check ran from hub-buildbox');
    expect(verificationOf({ verifier: null, probes: FROM_ALMA }).reason).toContain('servedOn and checkedFrom');
  });
});

const tool = (index: number, name: string, input: unknown, value: unknown): Step => ({
  kind: 'tool',
  index,
  call: { id: `c${String(index)}`, name, input },
  outcome: { ok: true, value },
  decision: 'mode',
  durationMs: 1,
});

describe('probesOf: the checks a turn ran', () => {
  it('counts a successful network check on this host or a machine; never a failed one or an ls (negative controls)', () => {
    const machineOf = (name: string, input: unknown) =>
      name === 'run_on_machine' ? (input as { machineId: string }).machineId : undefined;
    const probes = probesOf(
      [
        tool(
          0,
          'run_on_machine',
          { machineId: 'hub-buildbox', command: 'curl -m 10 http://10.0.0.6:3050/' },
          { exitCode: 0 },
        ),
        tool(
          1,
          'run_on_machine',
          { machineId: 'hub-buildbox', command: 'curl -m 10 http://10.0.0.6:3051/' },
          { exitCode: 7 },
        ),
        tool(2, 'run_on_machine', { machineId: 'hub-pi', command: 'ls -la' }, { exitCode: 0 }),
        tool(3, 'run_command', { command: 'set -o pipefail; curl -sm 5 localhost:3050 | head' }, { exitCode: 0 }),
        tool(4, 'read_file', { path: 'curl.md' }, { content: 'curl' }),
      ],
      machineOf,
    );
    expect(probes).toEqual([
      { machine: 'hub-buildbox', command: 'curl -m 10 http://10.0.0.6:3050/' },
      { machine: null, command: 'set -o pipefail; curl -sm 5 localhost:3050 | head' },
    ]);
  });
});

const SESSION: AgentSession = {
  id: 'sess',
  projectId: 'proj',
  profile: 'code',
  mode: 'acceptEdits',
  parentId: null,
  subagent: null,
  title: 't',
  status: 'running',
  ledger: { kind: 'session', projectId: 'proj', sessionId: 'sess' },
  createdAt: 1,
  updatedAt: 1,
};

/** `finish_task` through a real planning tool set, with the turn's probes and the verifier given. */
async function finish(input: unknown, probes: readonly MachineProbe[], verifier: VerifierReport | null) {
  const ports = fakePorts({ model: scriptedModel([]) });
  const tools = createPlanningToolSet({ verifier: () => Promise.resolve(verifier) }).create({
    ports,
    jsonSchemaOf: () => ({}),
  });
  const finishTool = tools.find((entry) => entry.name === 'finish_task');
  if (finishTool === undefined) throw new Error('no finish_task');
  const parts: Part[] = [];
  const context: AgentToolContext = {
    session: SESSION,
    ports,
    ledger: SESSION.ledger,
    signal: new AbortController().signal,
    emitPart: (part) => parts.push(part),
    turn: { id: 't1', changedPaths: () => [], toolSteps: () => 3, probes: () => probes },
  };
  const checked = await finishTool.input['~standard'].validate(input);
  if (checked.issues !== undefined) throw new Error(JSON.stringify(checked.issues));
  const result = await finishTool.execute(context, checked.value);
  return { result, part: parts.find((part) => part.type === 'known_unknowns') };
}

describe('finish_task marks the task verified or unverified', () => {
  it('unverified when it was checked only on its own host, verified when checked from another machine', async () => {
    const own = await finish(
      { servedOn: 'local', checkedFrom: 'local' },
      [{ machine: null, command: 'curl -m 5 localhost:3050' }],
      null,
    );
    expect(own.result).toMatchObject({ ok: true, value: { verification: 'unverified' } });
    expect(own.part).toMatchObject({ verification: { state: 'unverified', by: null } });
    const other = await finish({ servedOn: 'local', checkedFrom: 'hub-buildbox' }, FROM_ALMA, null);
    expect(other.result).toMatchObject({ ok: true, value: { verification: 'verified' } });
    expect(other.part).toMatchObject({ verification: { state: 'verified', by: 'second_machine' } });
  });

  it('a passing test verifies without naming machines; saying nothing and testing nothing is unverified', async () => {
    expect((await finish({}, [], GREEN)).part).toMatchObject({ verification: { state: 'verified', by: 'test' } });
    expect((await finish({}, [], null)).part).toMatchObject({ verification: { state: 'unverified' } });
  });

  it('refuses a machine name that is not text', async () => {
    await expect(finish({ servedOn: 3 }, [], null)).rejects.toThrow(/servedOn/);
  });
});
