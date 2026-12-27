/**
 * Multi-machine runs (A4.1), the orchestrator against fake role hosts: roles start in order and only once the group
 * before is ready; addresses are handed out where reachable (and the unreachable edge is said); `exit` roles must
 * finish with 0; a failure, a refusal and the timeout each end the run; and EVERY end tears everything down: each
 * process killed, each host closed, the run finished, the artifacts read back (with why when one is missing).
 */
import { describe, expect, it } from 'vitest';
import { addressesFor, addressFor } from '../../../server/features/runs/addresses.ts';
import { runProblem, startGroups } from '../../../server/features/runs/spec.ts';
import { fakeHosts, makeRun, orchestrator, role, THREE_ROLES } from './fakes.ts';

describe('a run of three roles', () => {
  it('starts in order, waits for readiness, hands out addresses, collects artifacts, tears down', async () => {
    const { provider, ledger } = fakeHosts({
      server: { lines: [{ after: 3, text: 'listening on 7000' }] },
      'client-a': { exitAfter: 2, files: { 'out.txt': 'joined' } },
      'client-b': { exitAfter: 3, files: { 'out.txt': 'offline' }, lanHost: '10.0.0.2' },
    });
    const run = makeRun(THREE_ROLES);
    await orchestrator(provider).execute(run);
    expect(run.state).toBe('passed');
    // The clients started only after the server's output said it was ready.
    const serverReady = run.events.findIndex((event) => event.kind === 'ready' && event.role === 'server');
    const clientStart = run.events.findIndex((event) => event.kind === 'started' && event.role !== 'server');
    expect(serverReady).toBeGreaterThan(-1);
    expect(clientStart).toBeGreaterThan(serverReady);
    expect(ledger.log.indexOf('spawn server')).toBeLessThan(ledger.log.indexOf('spawn client-a'));
    // Same sandbox: loopback. A Direct role elsewhere cannot reach a sandbox: no variable, an unreachable edge.
    expect(ledger.spawnedEnv.get('client-a')?.['SERVER_ADDR']).toBe('127.0.0.1:7000');
    expect(ledger.spawnedEnv.get('client-b')?.['SERVER_ADDR']).toBeUndefined();
    expect(run.edges).toEqual([
      {
        consumer: 'client-a',
        provider: 'server',
        variable: 'SERVER_ADDR',
        reachable: true,
        via: 'loopback',
        why: null,
      },
      {
        consumer: 'client-b',
        provider: 'server',
        variable: 'SERVER_ADDR',
        reachable: false,
        via: null,
        why: 'A sandbox reaches nothing outside itself in lan mode; choose the run network.',
      },
    ]);
    expect(run.events.some((event) => event.kind === 'unreachable' && event.role === 'client-b')).toBe(true);
    expect(run.roles.get('server')?.address).toBe('127.0.0.1:7000');
    expect(run.artifacts.map(({ id, content, reason }) => ({ id, content, reason }))).toEqual([
      { id: 'client-a:out.txt', content: 'joined', reason: null },
      { id: 'client-b:out.txt', content: 'offline', reason: null },
      { id: 'client-b:gone.txt', content: null, reason: 'not found' },
    ]);
    // Torn down: the server (a teardown role) killed, every host closed, the run finished.
    expect(ledger.log).toContain('kill server');
    expect(ledger.running.size).toBe(0);
    expect(ledger.open.size).toBe(0);
    expect(ledger.finished).toBe(1);
    expect(run.roles.get('server')?.state).toBe('stopped');
  });

  it('a timeout tears everything down, mid-run', async () => {
    const { provider, ledger } = fakeHosts({
      server: { lines: [{ after: 1, text: 'listening' }] },
      'client-a': {},
      'client-b': {},
    });
    const run = makeRun({ ...THREE_ROLES, timeoutSeconds: 1 });
    await orchestrator(provider).execute(run);
    expect(run.state).toBe('timed_out');
    expect(ledger.running.size).toBe(0);
    expect(ledger.open.size).toBe(0);
    expect(ledger.finished).toBe(1);
    for (const name of ['server', 'client-a', 'client-b']) {
      expect(run.roles.get(name)?.state).toBe('stopped');
      expect(run.roles.get(name)?.reason).toBe('Torn down at the timeout.');
    }
  });

  it('a timeout while the first group is still not ready: the later group never starts, the run is torn down', async () => {
    const { provider, ledger } = fakeHosts({ server: {} });
    const run = makeRun({ ...THREE_ROLES, timeoutSeconds: 1, readinessSeconds: 30 });
    await orchestrator(provider).execute(run);
    expect(run.state).toBe('timed_out');
    expect(ledger.log.filter((line) => line.startsWith('spawn'))).toEqual(['spawn server']);
    expect(ledger.open.size).toBe(0);
    expect(run.roles.get('client-a')?.state).toBe('stopped');
  });

  it('not ready in time fails the run', async () => {
    const { provider, ledger } = fakeHosts({ server: {} });
    const run = makeRun({ ...THREE_ROLES, readinessSeconds: 1 });
    await orchestrator(provider).execute(run);
    expect(run.state).toBe('failed');
    expect(run.roles.get('server')?.reason).toBe('Not ready within 1 s.');
    expect(ledger.open.size).toBe(0);
  });

  it('a readiness command is retried until it exits 0', async () => {
    const { provider } = fakeHosts({ server: { readyAfterProbes: 3 }, client: { exitAfter: 1 } });
    const run = makeRun({
      name: 'probe',
      timeoutSeconds: 10,
      roles: [
        role({ name: 'server', until: 'teardown', readiness: { kind: 'command', command: 'test -e up' } }),
        role({ name: 'client', order: 1 }),
      ],
    });
    await orchestrator(provider).execute(run);
    expect(run.state).toBe('passed');
  });

  it('a client exiting non-zero fails the run at once, and the rest is killed', async () => {
    const { provider, ledger } = fakeHosts({
      server: { lines: [{ after: 1, text: 'listening' }] },
      'client-a': { exitAfter: 1, exitCode: 3 },
      'client-b': {},
    });
    const run = makeRun(THREE_ROLES);
    await orchestrator(provider).execute(run);
    expect(run.state).toBe('failed');
    expect(run.roles.get('client-a')?.reason).toBe('Exited with 3.');
    expect(ledger.log).toContain('kill client-b');
    expect(ledger.open.size).toBe(0);
  });

  it('a server that dies early fails the run', async () => {
    const { provider } = fakeHosts({
      server: { lines: [{ after: 1, text: 'listening' }], exitAfter: 2 },
      'client-a': {},
      'client-b': {},
    });
    const run = makeRun(THREE_ROLES);
    await orchestrator(provider).execute(run);
    expect(run.state).toBe('failed');
    expect(run.roles.get('server')?.reason).toBe('Ended before the run did.');
  });

  it('a role refused its host fails the run before its group starts; what opened is still closed', async () => {
    const { provider, ledger } = fakeHosts({ server: { lines: [{ after: 1, text: 'listening' }] } });
    const refusing = {
      ...provider,
      open: (request: Parameters<typeof provider.open>[0], signal: AbortSignal) =>
        request.role.name === 'client-b'
          ? Promise.reject(new Error('no lease: up to none'))
          : provider.open(request, signal),
    };
    const run = makeRun(THREE_ROLES);
    await orchestrator(refusing).execute(run);
    expect(run.state).toBe('failed');
    expect(run.roles.get('client-b')?.reason).toBe('no lease: up to none');
    expect(ledger.open.size).toBe(0);
    expect(run.artifacts.find((artifact) => artifact.id === 'client-b:out.txt')?.reason).toBe(
      'The role never started.',
    );
  });

  it('stop ends a run like any end', async () => {
    const { provider, ledger } = fakeHosts({
      server: { lines: [{ after: 1, text: 'listening' }] },
      'client-a': {},
      'client-b': {},
    });
    const run = makeRun(THREE_ROLES);
    const done = orchestrator(provider).execute(run);
    await new Promise((resolve) => setTimeout(resolve, 100));
    run.endCause = 'stopped';
    run.abort.abort();
    await done;
    expect(run.state).toBe('stopped');
    expect(ledger.open.size).toBe(0);
  });
});

describe('addresses and the request', () => {
  const server = {
    name: 'server',
    placement: 'worker-direct' as const,
    unit: 'machine:a',
    lanHost: '10.0.0.5',
    port: 7000,
  };
  it('Direct to Direct across machines: the LAN address; same machine: loopback; a sandbox: none', () => {
    expect(addressFor({ ...server, name: 'c', unit: 'machine:b', port: null }, server)).toBe('10.0.0.5:7000');
    expect(addressFor({ ...server, name: 'c', port: null }, server)).toBe('127.0.0.1:7000');
    expect(
      addressFor({ name: 'c', placement: 'hub-sandbox', unit: 'hub:r', lanHost: null, port: null }, server),
    ).toBeNull();
    expect(addressesFor({ ...server, name: 'game-client', unit: 'machine:b', port: null }, [server]).env).toEqual({
      SERVER_ADDR: '10.0.0.5:7000',
    });
  });

  it('refuses a run that could only ever time out, duplicate names, a worker role without a folder', () => {
    expect(runProblem({ name: 'x', timeoutSeconds: 30, roles: [role({ name: 's', until: 'teardown' })] })).toMatch(
      /finish by itself/,
    );
    expect(runProblem({ name: 'x', timeoutSeconds: 30, roles: [role({ name: 'a' }), role({ name: 'a' })] })).toMatch(
      /Two roles/,
    );
    expect(runProblem({ name: 'x', timeoutSeconds: 30, roles: [role({ name: 'a', machineId: 'm' })] })).toMatch(
      /folder/,
    );
    expect(runProblem({ name: 'x', timeoutSeconds: 2, roles: [role({ name: 'a' })] })).toMatch(/timeout/);
    expect(runProblem(THREE_ROLES)).toBeNull();
    expect(startGroups(THREE_ROLES.roles).map((group) => group.map((r) => r.name))).toEqual([
      ['server'],
      ['client-a', 'client-b'],
    ]);
  });
});
