/**
 * The check a run passes before it starts in local mode (./own-guard.ts), pure: this app's own ports on any machine,
 * its own storage on this machine. The real engine and workers: ./verify-local-runs.test.ts.
 */
import { describe, expect, it } from 'vitest';
import type { RunRoleSpec } from '../../../src/api/contract/runs.ts';
import { ownProblem, type OwnFacts } from './own-guard.ts';

const OWN: OwnFacts = {
  ports: [8787, 47800],
  files: ['/home/me/.local/share/cuck/cuck.db', '/home/me/.local/share/cuck/app-secret.key'],
  dirs: ['/home/me/.local/share/cuck/storage'],
};

const role = (overrides: Partial<RunRoleSpec> = {}): RunRoleSpec => ({
  name: 'r',
  machineId: 'm_here',
  level: 'direct',
  workdir: '/home/me/work/game',
  command: 'npm test',
  order: 0,
  readiness: { kind: 'none' },
  port: null,
  until: 'exit',
  artifacts: [],
  ...overrides,
});

const here = () => true;
const elsewhere = () => false;
const problem = (spec: RunRoleSpec, onThisMachine = here) => ownProblem(OWN, { roles: [spec] }, onThisMachine);

describe('a run and this app’s own ports and storage', () => {
  it('passes a run that keeps away from both', () => {
    expect(problem(role())).toBeNull();
    expect(problem(role({ port: 7000, command: 'node server.js --port 7000' }))).toBeNull();
    // A number that merely contains a port is not it.
    expect(problem(role({ command: 'sleep 187870' }))).toBeNull();
    // The app folder's projects are beside its storage, not in it.
    expect(problem(role({ workdir: '/home/me/.local/share/cuck/projects/game' }))).toBeNull();
  });

  it('refuses this app’s port, taken or named, on any machine', () => {
    expect(problem(role({ port: 8787 }), elsewhere)).toMatch(/port 8787 is this app’s own/);
    expect(problem(role({ command: 'curl http://10.10.1.5:47800/' }), elsewhere)).toMatch(/names port 47800/);
    expect(problem(role({ readiness: { kind: 'command', command: 'nc -z 127.0.0.1 8787' } }), elsewhere)).toMatch(
      /names port 8787/,
    );
  });

  it('refuses this app’s storage on this machine: a folder holding it, inside it, or a command naming it', () => {
    expect(problem(role({ workdir: '/home/me/.local/share/cuck' }))).toMatch(/holds this app’s own storage/);
    expect(problem(role({ workdir: '/home/me' }))).toMatch(/holds this app’s own storage/);
    expect(problem(role({ workdir: '/home/me/.local/share/cuck/storage/uploads' }))).toMatch(/own storage/);
    expect(problem(role({ command: 'cp ../cuck.db /tmp/x' }))).toMatch(/names cuck\.db/);
    expect(problem(role({ command: 'cat /home/me/.local/share/cuck/storage/a' }))).toMatch(/names storage/);
    // `cuck.dbx` and `my-cuck.db` are other files.
    expect(problem(role({ command: 'cat cuck.dbx my-cuck.db' }))).toBeNull();
  });

  it('leaves another machine’s folders alone: its paths are not this machine’s', () => {
    expect(problem(role({ workdir: '/home/me' }), elsewhere)).toBeNull();
    expect(problem(role({ command: 'cat cuck.db' }), elsewhere)).toBeNull();
  });

  it('checks every role, the first problem answering', () => {
    expect(ownProblem(OWN, { roles: [role({ name: 'ok' }), role({ name: 'bad', port: 47800 })] }, here)).toMatch(
      /^bad: /,
    );
  });
});
