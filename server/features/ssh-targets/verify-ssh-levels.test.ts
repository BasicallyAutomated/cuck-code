/**
 * verify-ssh-levels, A6.2, against the DISPOSABLE target (scratch-vm) through a paired worker:
 *  - a command without a lease is refused and nothing reaches the worker or the audit;
 *  - a READ lease runs a read without asking (even in `ask` mode) and refuses a write the person allowed;
 *  - in `auto`, with a reviewer that would allow anything, every write goes to the person: declined, nothing happens
 *    on the device; allowed, it does;
 *  - the kill switch stops a running command: the call returns at once as killed, the device's process is gone, the
 *    lease is ended and the next command is refused.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  CODE_PROFILE,
  createRuntime,
  modelReviewer,
  type Mode,
  type ModelPort,
  type ModeCeiling,
} from '@cuckcode/agent-runtime';
import { createSshToolSet, NETWORK_WRITE_REASON } from '@cuckcode/agent-runtime/tools';
import { done, fakePorts, scriptedModel } from '@cuckcode/agent-runtime/testing';
import { until } from '../machines/fixture.ts';
import { proofStack, SECRET, type ProofStack } from './proof-stack.ts';
import type { SshTables } from './repo.ts';
import { sshTargetUnderTest } from './scratch.ts';
import type { SshTargetRecord } from './repo.ts';
import { credentialOpener, secretNamesOf, sshToolAccess } from './tool-port.ts';

const alias = sshTargetUnderTest();
const CEILING: ModeCeiling = { max: 'auto', reason: 'keys' };
const allowAll: ModelPort = {
  async *stream() {
    await Promise.resolve();
    yield { type: 'text.delta', text: '{"verdict":"allow"}' };
    yield done('end_turn');
  },
};

describe.skipIf(alias === null || process.platform === 'win32')('verify-ssh-levels: leases and the gate', () => {
  let s: ProofStack;
  let target: SshTargetRecord;
  const actor = () => ({ userId: s.alice.userId, serverAdmin: false });
  const exists = (file: string) => s.scratch.sh(`test -e ${file} && echo there || echo absent`);

  /** One turn of scripted calls; answers what the person was asked and each call's outcome. */
  async function turn(
    mode: Mode,
    calls: readonly { name: string; input: unknown }[],
    answer: 'allow_once' | 'deny',
    lease: 'read' | 'write' | null,
  ) {
    const ports = fakePorts({
      model: scriptedModel([
        [...calls.map((call, i) => ({ type: 'tool_use' as const, id: `c${String(i)}`, ...call })), done('tool_use')],
        [done('end_turn')],
      ]),
      reviewer: modelReviewer({ model: allowAll }),
    });
    const runtime = createRuntime(
      ports,
      { ...CODE_PROFILE, toolFolders: [], maxStepsPerTurn: 4 },
      {
        jsonSchemaOf: () => ({ type: 'object' }),
        extraToolSets: [createSshToolSet(sshToolAccess(s.t.built.services, s.principal, s.ssh))],
      },
    );
    const session = await runtime.createSession({ projectId: s.project.id, title: 'l', mode, ceiling: CEILING });
    if (lease !== null)
      await s.ssh.startLease(actor(), { targetId: target.id, level: lease, purpose: 'proof', sessionId: session.id });
    const asked: { tool: string; escalation: string | null }[] = [];
    const result = await runtime.runTurn(
      session.id,
      'Look after the router.',
      {
        emit: () => undefined,
        askPerson: (request, escalation) => {
          asked.push({ tool: request.tool, escalation });
          return Promise.resolve(answer);
        },
      },
      new AbortController().signal,
    );
    const outcomes = result.steps.flatMap((step) => (step.kind === 'tool' ? [step.outcome] : []));
    // Each turn's lease ends with it, so the kill switch below finds only its own.
    for (const open of await s.ssh.leasesOfSession(session.id)) await s.ssh.endLease(open.id, actor());
    return { asked, outcomes: JSON.stringify(outcomes), sessionId: session.id };
  }

  beforeAll(async () => {
    s = await proofStack(alias ?? '', 'ssh-levels');
    target = await s.ssh.targets.create(
      actor(),
      {
        projectId: s.project.id,
        name: 'scratch',
        host: s.scratch.host,
        port: s.scratch.port,
        username: s.scratch.user,
        credentialSecret: SECRET,
        hostKey: s.scratch.hostKey,
        viaMachineId: s.machineId,
        viaRoot: s.workerRoot,
        readCommands: ['uname', 'cat /etc/hostname'],
      },
      secretNamesOf(s.t.built.services, s.principal),
    );
  }, 400_000);
  afterAll(async () => {
    await s.close();
  });

  it('a command without a lease is refused; nothing reaches the worker or the audit', async () => {
    // The person holds a lease for ANOTHER session: it is not this session's.
    await s.ssh.startLease(actor(), { targetId: target.id, level: 'write', purpose: 'other', sessionId: 'other' });
    const { outcomes, asked } = await turn(
      'auto',
      [{ name: 'ssh_read', input: { targetId: target.id, command: 'uname -a' } }],
      'allow_once',
      null,
    );
    expect(outcomes).toContain('holds no lease');
    expect(asked).toEqual([]);
    expect(s.sent).toEqual([]);
    const db = s.t.built.services.db.$extendTables<SshTables>();
    expect(await db.selectFrom('ssh_target_audit').selectAll().execute()).toEqual([]);
    for (const open of await s.ssh.leasesOfSession('other')) await s.ssh.endLease(open.id, actor());
  }, 120_000);

  it('a read lease runs a read without asking, and refuses a write the person allowed', async () => {
    const file = `/tmp/${s.scratch.mark}-read-lease`;
    const { outcomes, asked } = await turn(
      'ask',
      [
        { name: 'ssh_read', input: { targetId: target.id, command: 'uname -s' } },
        { name: 'ssh_run', input: { targetId: target.id, command: `touch ${file}` } },
      ],
      'allow_once',
      'read',
    );
    expect(outcomes).toContain('Linux');
    // Only the write was put to the person (ask mode); the read never was.
    expect(asked.map((each) => each.tool)).toEqual(['ssh_run']);
    expect(outcomes).toContain('needs a write lease');
    expect(exists(file)).toBe('absent');
  }, 120_000);

  it('auto: every write goes to the person, whatever the reviewer would allow', async () => {
    const file = `/tmp/${s.scratch.mark}-auto`;
    const call = { name: 'ssh_run', input: { targetId: target.id, command: `touch ${file}` } };
    const declined = await turn('auto', [call], 'deny', 'write');
    expect(declined.asked).toEqual([
      { tool: 'ssh_run', escalation: expect.stringContaining(NETWORK_WRITE_REASON) as string },
    ]);
    expect(exists(file)).toBe('absent');
    const allowed = await turn('auto', [call], 'allow_once', 'write');
    expect(allowed.asked).toHaveLength(1);
    expect(allowed.outcomes).toContain('"exitCode":0');
    expect(exists(file)).toBe('there');
  }, 180_000);

  it('the kill switch stops a running command on the device', async () => {
    const seconds = 4000 + Math.floor(Math.random() * 900);
    const sessionId = `kill-${s.scratch.mark}`;
    await s.ssh.startLease(actor(), { targetId: target.id, level: 'write', purpose: 'kill', sessionId });
    const running = s.ssh.run(
      actor(),
      { targetId: target.id, sessionId, command: `sleep ${String(seconds)}; echo finished`, as: 'write' },
      credentialOpener(s.t.built.services, s.principal),
    );
    const probe = `pgrep -f '[s]leep ${String(seconds)}' >/dev/null && echo running || echo gone`;
    await until(() => s.scratch.sh(probe) === 'running', 'the command to start on the device', 60_000);
    const started = Date.now();
    expect(await s.ssh.killSwitch(actor(), target.id)).toBe(1);
    const result = await running;
    expect(result.termination).toBe('killed');
    expect(result.output).not.toContain('finished');
    expect(Date.now() - started).toBeLessThan(15_000);
    await until(() => s.scratch.sh(probe) === 'gone', 'the device’s process to stop', 20_000);
    const db = s.t.built.services.db.$extendTables<SshTables>();
    const lease = await db
      .selectFrom('ssh_target_leases')
      .select(['end_reason', 'id'])
      .where('session_id', '=', sessionId)
      .executeTakeFirstOrThrow();
    expect(lease.end_reason).toBe('killed');
    const audit = await db.selectFrom('ssh_target_audit').select('outcome').where('lease_id', '=', lease.id).execute();
    expect(audit).toEqual([{ outcome: 'killed' }]);
    const after = await s.ssh
      .run(
        actor(),
        { targetId: target.id, sessionId, command: 'uname', as: 'read' },
        credentialOpener(s.t.built.services, s.principal),
      )
      .catch((error: unknown) => (error as { code?: string }).code);
    expect(after).toBe('no_lease');
  }, 180_000);
});
