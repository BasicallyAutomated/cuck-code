/**
 * verify-ssh-targets, A6.1: an agent's SSH command reaches the DISPOSABLE target (scratch-vm) through a paired worker,
 * with the credential a project secret resolved by NAME at the moment the command goes to the worker. The planted
 * canary (the private key itself) appears in the call's env and nowhere else: not in the tool results, the transcript
 * and events, the model's requests, the command lines sent to the worker, the audits and events, or a log line; a
 * file on the device holding it comes back as `[secret:NAME]`. The host key is pinned: a target pinned to another key
 * is refused before anything runs on the device, audited, and the presented key is logged.
 *
 *   CC_SSH_TARGET=$RIG_SCRATCH TEST_DATABASE_URL=… vitest run --project server <this file>
 */
import { Writable } from 'node:stream';
import Fastify from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CODE_PROFILE, createRuntime, modelReviewer, type ModelPort, type ModeCeiling } from '@cuckcode/agent-runtime';
import { createSshToolSet, NETWORK_WRITE_REASON } from '@cuckcode/agent-runtime/tools';
import { done, fakePorts, manualClock, scriptedModel } from '@cuckcode/agent-runtime/testing';
import { parseHostKey } from '../../../packages/cli/src/worker/ssh.ts';
import { LOG_CENSORING } from '../../core/app.ts';
import { canaryPieces, hits, proofStack, SECRET, type ProofStack } from './proof-stack.ts';
import type { SshTables } from './repo.ts';
import { sshTargetUnderTest } from './scratch.ts';
import { SshRefusal } from './targets.ts';
import { secretNamesOf, sshToolAccess } from './tool-port.ts';

const alias = sshTargetUnderTest();
const CEILING: ModeCeiling = { max: 'auto', reason: 'keys' };
const allowAll: ModelPort = {
  async *stream() {
    await Promise.resolve();
    yield { type: 'text.delta', text: '{"verdict":"allow"}' };
    yield done('end_turn');
  },
};

describe.skipIf(alias === null || process.platform === 'win32')('verify-ssh-targets: through a worker', () => {
  let s: ProofStack;
  const actor = () => ({ userId: s.alice.userId, serverAdmin: false });
  const target = (name: string, hostKey: string) =>
    s.ssh.targets.create(
      actor(),
      {
        projectId: s.project.id,
        name,
        host: s.scratch.host,
        port: s.scratch.port,
        username: s.scratch.user,
        credentialSecret: SECRET,
        hostKey,
        viaMachineId: s.machineId,
        viaRoot: s.workerRoot,
        readCommands: ['cat /etc/hostname', 'uname'],
      },
      secretNamesOf(s.t.built.services, s.principal),
    );

  beforeAll(async () => {
    s = await proofStack(alias ?? '', 'ssh-proof');
  }, 400_000);
  afterAll(async () => {
    await s.close();
  });

  it('the worker scans the host key the person then pins', async () => {
    const keys = await s.ssh.scanHostKeys(actor(), {
      machineId: s.machineId,
      root: s.workerRoot,
      host: s.scratch.host,
      port: s.scratch.port,
    });
    const real = parseHostKey(s.scratch.hostKey);
    expect(real).not.toBeNull();
    expect(keys.map((key) => key.fingerprint)).toContain(real?.fingerprint);
  }, 120_000);

  it('a command reaches the device; the credential never appears outside the call’s env', async () => {
    const pinned = await target('scratch', s.scratch.hostKey);
    const planted = `/tmp/${s.scratch.mark}-planted`;
    s.scratch.sh(`umask 077; printf '%s' '${s.credential}' > ${planted}`);
    const model = scriptedModel([
      [
        {
          type: 'tool_use',
          id: 'c1',
          name: 'ssh_read',
          input: { targetId: pinned.id, command: 'cat /etc/hostname' },
        },
        {
          type: 'tool_use',
          id: 'c2',
          name: 'ssh_run',
          input: { targetId: pinned.id, command: `cat ${planted}; echo; echo "carrier:\${CC_SV_0:-absent}"` },
        },
        done('tool_use'),
      ],
      [{ type: 'text.delta', text: 'Done.' }, done('end_turn')],
    ]);
    const ports = fakePorts({
      model,
      reviewer: modelReviewer({ model: allowAll }),
      clock: manualClock(1_000),
    });
    const runtime = createRuntime(
      ports,
      { ...CODE_PROFILE, toolFolders: [], maxStepsPerTurn: 4 },
      {
        jsonSchemaOf: () => ({ type: 'object' }),
        extraToolSets: [createSshToolSet(sshToolAccess(s.t.built.services, s.principal, s.ssh))],
      },
    );
    const session = await runtime.createSession({
      projectId: s.project.id,
      title: 'n',
      mode: 'auto',
      ceiling: CEILING,
    });
    await s.ssh.startLease(actor(), { targetId: pinned.id, level: 'write', purpose: 'proof', sessionId: session.id });
    const events: unknown[] = [];
    const asked: (string | null)[] = [];
    const turn = await runtime.runTurn(
      session.id,
      'Check the router.',
      {
        emit: (event) => events.push(event),
        askPerson: (_request, escalation) => {
          asked.push(escalation);
          return Promise.resolve('allow_once');
        },
      },
      new AbortController().signal,
    );
    expect(turn.status).toBe('done');
    const turns = await ports.sessions.listTurns(session.id, { limit: 10 });
    const steps = JSON.stringify(turns.flatMap((each) => each.steps));

    // It ran on the device: its hostname, read over the alias, came back through the worker.
    expect(steps).toContain(s.scratch.sh('cat /etc/hostname'));
    // The file holding the key came back scrubbed; the carrier never reached the device's environment.
    expect(steps).toContain(`[secret:${SECRET}]`);
    expect(steps).toContain('carrier:absent');
    // The write went to the person in auto, with the reviewer allowing everything it was asked.
    expect(asked).toEqual([expect.stringContaining(NETWORK_WRITE_REASON)]);

    const db = s.t.built.services.db.$extendTables<SshTables>();
    const table = async (name: keyof SshTables) => JSON.stringify(await db.selectFrom(name).selectAll().execute());
    const sshCalls = s.sent.filter(
      (call) => call.tool === 'cmd.run' && JSON.stringify(call.input).includes('ssh-agent'),
    );
    expect(sshCalls).toHaveLength(2);
    for (const call of sshCalls) expect((call.input as { env: unknown }).env).toEqual({ CC_SV_0: s.credential });
    const lines: string[] = [];
    const logger = Fastify({
      logger: {
        level: 'info',
        stream: new Writable({
          write(chunk: Buffer, _encoding, next) {
            lines.push(chunk.toString('utf8'));
            next();
          },
        }),
        ...LOG_CENSORING,
      },
    });
    logger.log.info({ result: steps }, 'tool result');
    logger.log.error({ err: new Error(`ssh failed with ${s.credential}`) }, 'the command failed');
    await logger.close();
    const places: Record<string, string> = {
      toolResults: steps,
      transcript: JSON.stringify(turns) + JSON.stringify(events),
      modelSaw: JSON.stringify(model.requests),
      commandLines: JSON.stringify(
        s.sent.map((each) => ({ ...each, input: { ...(each.input as object), env: null } })),
      ),
      machineAudit: await table('machine_tool_audit'),
      machineEvents: await table('machine_events'),
      sshAudit: await table('ssh_target_audit'),
      sshEvents: await table('ssh_target_events'),
      sshTargets: await table('ssh_targets'),
      serverLog: lines.join(''),
    };
    for (const piece of canaryPieces(s.credential))
      for (const [place, text] of Object.entries(places)) expect(hits(text, piece), place).toBe(0);
    const audit = await db.selectFrom('ssh_target_audit').select(['class', 'program', 'outcome']).execute();
    expect(audit).toEqual([
      { class: 'read', program: 'cat', outcome: 'ok' },
      { class: 'write', program: 'cat', outcome: 'ok' },
    ]);
  }, 300_000);

  it('the host key is pinned: another key is refused before anything runs, audited and logged', async () => {
    const real = parseHostKey(s.scratch.hostKey);
    const wrong = await target('scratch-wrong-pin', s.wrongHostKey);
    await s.ssh.startLease(actor(), { targetId: wrong.id, level: 'write', purpose: 'pin', sessionId: 'pin-session' });
    const touched = `/tmp/${s.scratch.mark}-mismatch`;
    const refused = await s.ssh
      .run(actor(), { targetId: wrong.id, sessionId: 'pin-session', command: `touch ${touched}`, as: 'write' }, () =>
        Promise.resolve(null),
      )
      .catch((error: unknown) => error);
    // The opener above refuses the credential: the pin is checked with the real one instead.
    expect(refused).toBeInstanceOf(SshRefusal);
    const access = sshToolAccess(s.t.built.services, s.principal, s.ssh);
    const answer = await access.run(
      s.project.id,
      { targetId: wrong.id, command: `touch ${touched}`, as: 'write' },
      { sessionId: 'pin-session', signal: new AbortController().signal },
    );
    expect(answer).toMatchObject({ ok: false, code: 'host_key' });
    expect(s.scratch.sh(`test -e ${touched} && echo there || echo absent`)).toBe('absent');
    const db = s.t.built.services.db.$extendTables<SshTables>();
    const mismatch = await db
      .selectFrom('ssh_target_events')
      .select(['details'])
      .where('target_id', '=', wrong.id)
      .where('action', '=', 'ssh.host_key.mismatch')
      .execute();
    expect(mismatch).toHaveLength(1);
    const details = (
      typeof mismatch[0]?.details === 'string' ? JSON.parse(mismatch[0].details) : mismatch[0]?.details
    ) as {
      pinned: string;
      presented: string | null;
    };
    expect(details.pinned).toBe(parseHostKey(s.wrongHostKey)?.fingerprint);
    expect(details.presented).toBe(real?.fingerprint);
    const outcomes = await db
      .selectFrom('ssh_target_audit')
      .innerJoin('ssh_target_leases', 'ssh_target_leases.id', 'ssh_target_audit.lease_id')
      .select(['ssh_target_audit.outcome'])
      .where('ssh_target_leases.target_id', '=', wrong.id)
      .execute();
    expect(outcomes.map((row) => row.outcome)).toEqual(['error', 'host_key_mismatch']);
  }, 180_000);
});
