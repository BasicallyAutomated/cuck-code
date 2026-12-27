/**
 * The installers (packaging/self-update/install-{runner,watchdog}.sh and their uninstallers), run under CCSU_PREFIX
 * (every fixed path in a scratch folder) with the fake docker, systemctl and ssh: the secrets are made on the host,
 * 0600, never printed, kept on a re-run, and the app's copy matches; the runner's code is the archive of one commit;
 * the units and the drop-in name the site's folders; the builder's caps are checked, and an uncapped builder is
 * refused; the Node tarball is checked against its pinned hash; the watchdog's key is made on the watchdog's machine
 * and lands here as a forced command, once, and the uninstaller takes it out again.
 */
import { execFileSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, readlinkSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { userInfo } from 'node:os';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PKG, ROOT, sandbox, siteFile, type Sandbox } from './harness.ts';

let box: Sandbox;
let prefix: string;
let site: string;
let repo: string;
let commit: string;
let runnerConfig: string;
const etc = () => path.join(prefix, 'etc/cc-self-update/test');

/** A repository holding this tree's runner and packaging files, committed, as the canonical one would. */
function runnerRepo(): void {
  repo = path.join(box.dir, 'repo');
  for (const rel of ['deploy-runner', 'runner/src/strict.ts', 'packaging/self-update']) {
    cpSync(path.join(ROOT, rel), path.join(repo, rel), { recursive: true });
  }
  const git = (...args: string[]) =>
    execFileSync('git', ['-C', repo, '-c', 'user.email=t@localhost', '-c', 'user.name=t', ...args], {
      env: box.env,
      encoding: 'utf8',
    }).trim();
  git('init', '-q', '-b', 'main');
  git('add', '-A');
  git('commit', '-q', '-m', 'runner');
  commit = git('rev-parse', 'HEAD');
}

beforeEach(() => {
  box = sandbox();
  prefix = path.join(box.dir, 'root');
  runnerRepo();
  // The pinned Node, already in place (the download itself is checked in its own test).
  const nodeBin = path.join(prefix, 'opt/cc-self-update/node-v24.21.0/bin');
  mkdirSync(nodeBin, { recursive: true });
  writeFileSync(
    path.join(nodeBin, 'node'),
    `#!/bin/sh\n[ "$1" = --version ] && { echo v24.21.0; exit 0; }\nexec ${process.execPath} "$@"\n`,
  );
  chmodSync(path.join(nodeBin, 'node'), 0o755);
  site = siteFile(box, {
    CCSU_REPO: repo,
    CCSU_APP_SECRET_COPY: path.join(box.dir, 'compose/run/app.secret'),
    CCSU_COMPOSE_DIR: path.join(box.dir, 'compose'),
    CCSU_DOCKER_CONFIG: path.join(box.dir, 'var/docker'),
    CCSU_BUILD_CPUS: '2',
    CCSU_BUILD_MEMORY: '8g',
  });
  writeFileSync(path.join(box.state, 'builder.caps'), '8589934592 200000 100000 cc-build.slice\n');
  runnerConfig = path.join(box.dir, 'runner.json');
  const check = (kind: string, extra: Record<string, string>) => ({
    kind,
    url: 'https://127.0.0.1:47800/__lan/x',
    ...extra,
  });
  writeFileSync(
    runnerConfig,
    JSON.stringify({
      runnerId: 'test-deploys',
      journalPath: path.join(box.dir, 'var/journal.db'),
      shipLogDir: path.join(box.dir, 'var/ship'),
      listen: { host: '127.0.0.1', port: 7431 },
      clients: {
        app: { secretFile: path.join(etc(), 'app.secret'), role: 'hub' },
        watchdog: { secretFile: path.join(etc(), 'watchdog.secret'), role: 'watchdog' },
      },
      watchdog: { quietMs: 60000 },
      targets: [
        {
          id: 'cuckcode',
          name: 'This Cuck Code',
          images: ['cuckcode-serve'],
          compose: {
            project: 'cuckcode',
            cwd: path.join(box.dir, 'compose'),
            files: [path.join(box.dir, 'compose/compose.yml')],
          },
          health: {
            checks: [
              check('version', { field: 'build' }),
              check('page', { contains: 'x' }),
              check('read', { contains: 'y' }),
            ],
          },
        },
      ],
    }),
  );
});
afterEach(() => {
  box.cleanup();
});

const install = (extra: string[] = [], env: Record<string, string> = {}) =>
  box.run(
    path.join(PKG, 'install-runner.sh'),
    [
      '--instance',
      'test',
      '--site',
      site,
      '--runner-config',
      runnerConfig,
      '--repo',
      repo,
      '--commit',
      'main',
      ...extra,
    ],
    { CCSU_PREFIX: prefix, ...env },
  );
const mode = (file: string): string => (statSync(file).mode & 0o777).toString(8);

describe('install-runner.sh', () => {
  it('installs the code of one commit, the config, the units and the capped builder, and makes the secrets here', () => {
    const ran = install();
    expect(ran.status, ran.out).toBe(0);
    const opt = path.join(prefix, 'opt/cc-self-update');
    expect(readlinkSync(path.join(opt, 'current'))).toBe(commit);
    expect(existsSync(path.join(opt, commit, 'deploy-runner/main.ts'))).toBe(true);
    expect(existsSync(path.join(opt, commit, 'runner/src/strict.ts'))).toBe(true);
    expect(JSON.parse(readFileSync(path.join(opt, commit, 'package.json'), 'utf8'))).toMatchObject({ type: 'module' });
    // The code came out of the repository through root's own mirror: the only git run in the repository was the
    // boxed, unprivileged one (a bundle and a tip), never root's.
    const inRepo = box.systemdRunLog().filter((l) => l.includes(`-C ${repo}`));
    expect(inRepo.length).toBeGreaterThan(0);
    for (const line of inRepo)
      expect(line).toMatch(/-p User=\S+ .*-p PrivateNetwork=yes .* (rev-parse|bundle create) /);
    expect(existsSync(path.join(box.dir, 'var/runner-code.git/HEAD'))).toBe(true);
    for (const secret of ['app.secret', 'watchdog.secret', 'owner.totp'])
      expect(mode(path.join(etc(), secret))).toBe('600');
    expect(mode(etc())).toBe('700');
    const copy = path.join(box.dir, 'compose/run/app.secret');
    expect(readFileSync(copy, 'utf8')).toBe(readFileSync(path.join(etc(), 'app.secret'), 'utf8'));
    expect(mode(copy)).toBe('600');
    expect(readFileSync(path.join(etc(), 'owner.totp'), 'utf8').trim()).toMatch(/^[A-Z2-7]{32}$/);
    // Never printed: no secret's text is in the output, only its path and a fingerprint.
    for (const secret of ['app.secret', 'watchdog.secret', 'owner.totp']) {
      expect(ran.out).not.toContain(readFileSync(path.join(etc(), secret), 'utf8').trim());
      expect(ran.out).toContain(path.join(etc(), secret));
    }
    const units = path.join(prefix, 'etc/systemd/system');
    expect(readFileSync(path.join(units, 'cc-deploy-runner@.service'), 'utf8')).toMatch(/^KillMode=process$/m);
    expect(readFileSync(path.join(units, 'cc-build.slice'), 'utf8')).toMatch(/^MemoryMax=8G$/m);
    const dropIn = readFileSync(path.join(units, 'cc-deploy-runner@test.service.d/paths.conf'), 'utf8');
    expect(dropIn).toContain(`ReadWritePaths=${path.join(box.dir, 'compose')}`);
    expect(dropIn).toContain(`ReadWritePaths=${path.join(box.dir, 'data')}`);
    const create = box.dockerLog().find((l) => l.startsWith('buildx create'));
    expect(create).toContain('--driver docker-container');
    expect(create).toContain(
      'cgroup-parent=cc-build.slice,memory=8g,memory-swap=8g,cpu-quota=200000,cpu-period=100000',
    );
  });

  it('keeps every secret on a re-run, and does not make the builder twice', () => {
    expect(install().status).toBe(0);
    const before = ['app.secret', 'watchdog.secret', 'owner.totp'].map((s) =>
      readFileSync(path.join(etc(), s), 'utf8'),
    );
    expect(install().status).toBe(0);
    const after = ['app.secret', 'watchdog.secret', 'owner.totp'].map((s) => readFileSync(path.join(etc(), s), 'utf8'));
    expect(after).toEqual(before);
    expect(box.dockerLog().filter((l) => l.startsWith('buildx create'))).toHaveLength(1);
  });

  it('refuses a builder whose caps did not take effect (the control: an uncapped default builder)', () => {
    writeFileSync(path.join(box.state, 'builder.caps'), '0 0 0 \n');
    const ran = install();
    expect(ran.status).not.toBe(0);
    expect(ran.out).toMatch(/caps did not take effect/);
  });

  it("with the systemd cgroup driver, takes the caps on the builder's own scope and checks its CPU weight", () => {
    writeFileSync(path.join(box.state, 'builder.caps'), '8589934592 200000 100000 \n');
    const ran = install([], { FAKE_CGROUP_DRIVER: 'systemd' });
    expect(ran.status, ran.out).toBe(0);
    expect(ran.out).toMatch(/cpu-shares 128/);
    // The controls: no CPU weight, or no memory cap, is refused on that driver too.
    expect(install([], { FAKE_CGROUP_DRIVER: 'systemd', FAKE_CPU_SHARES: '0' }).status).not.toBe(0);
    writeFileSync(path.join(box.state, 'builder.caps'), '0 200000 100000 \n');
    expect(install([], { FAKE_CGROUP_DRIVER: 'systemd' }).status).not.toBe(0);
  });

  it('refuses a Node tarball that is not the pinned one, and installs nothing', () => {
    execFileSync('rm', ['-r', path.join(prefix, 'opt/cc-self-update/node-v24.21.0')]);
    const junk = path.join(box.dir, 'node.tar.xz');
    writeFileSync(junk, 'not node');
    const ran = install(['--node-tarball', junk]);
    expect(ran.status).not.toBe(0);
    expect(ran.out).toMatch(/does not match its pinned SHA-256/);
    expect(existsSync(path.join(prefix, 'opt/cc-self-update/node-v24.21.0'))).toBe(false);
  });

  it('refuses a runner config the runner itself would not load, and starts nothing', () => {
    writeFileSync(runnerConfig, JSON.stringify({ runnerId: 'x' }));
    const ran = install();
    expect(ran.status).not.toBe(0);
    expect(ran.out).toMatch(/does not load/);
  });
});

describe('install-watchdog.sh and uninstall-watchdog.sh', () => {
  const fakeSsh = () => {
    // ssh [-o …]… <host> <command>: runs the command here, as the watchdog's machine would.
    writeFileSync(
      path.join(box.dir, 'fakes/ssh'),
      '#!/bin/sh\nprintf \'%s\\n\' "$*" >>"$FAKE_STATE/ssh.log"\nwhile [ "$1" = -o ] || [ "$1" = -C ]; do [ "$1" = -o ] && shift; shift; done\nshift\nexec sh -c "$*"\n',
    );
    chmodSync(path.join(box.dir, 'fakes/ssh'), 0o755);
  };
  it('makes the key on the watchdog machine, installs it here as a forced command once, copies the secret by stdin', () => {
    expect(install().status).toBe(0);
    fakeSsh();
    const there = path.join(box.dir, 'watchdog-host/cc-watchdog');
    const authorized = path.join(box.dir, 'authorized_keys');
    writeFileSync(authorized, 'ssh-ed25519 AAAAexisting someone-else\n');
    const hostKey = path.join(box.dir, 'host_key');
    execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', hostKey]);
    const wdConfig = path.join(box.dir, 'watchdog.json');
    writeFileSync(
      wdConfig,
      JSON.stringify({
        watchdogId: 'test-watchdog',
        journalPath: '/state/journal.db',
        runner: { url: 'http://127.0.0.1:7431', clientId: 'watchdog', secretFile: '/config/runner.secret' },
        pollMs: 10000,
        quietMs: 60000,
        targets: [
          {
            id: 'cuckcode',
            name: 'This Cuck Code',
            health: [{ kind: 'page', url: 'https://127.0.0.1:47800/__lan/login', contains: 'x' }],
            rollback: {
              name: 'rollback',
              argv: ['ssh', '-i', '/config/cc_watchdog', 'root@127.0.0.1', 'cuckcode', '{jobId}'],
            },
          },
        ],
      }),
    );
    const env = { CCSU_PREFIX: prefix, CCSU_AUTHORIZED_KEYS: authorized, CCSU_HOST_KEY: `${hostKey}.pub` };
    const args = [
      '--instance',
      'test',
      '--host',
      'watchdog-host',
      '--runner-host',
      '127.0.0.1',
      '--config',
      wdConfig,
      '--dir',
      there,
    ];
    const first = box.run(path.join(PKG, 'install-watchdog.sh'), args, env);
    expect(first.status, first.out).toBe(0);
    expect(box.run(path.join(PKG, 'install-watchdog.sh'), args, env).status).toBe(0);
    const lines = readFileSync(authorized, 'utf8').trim().split('\n');
    expect(lines[0]).toBe('ssh-ed25519 AAAAexisting someone-else');
    const forced = lines.filter((l) => l.includes('cc-watchdog-rollback-test'));
    expect(forced).toHaveLength(1);
    const pub = readFileSync(path.join(there, 'config/cc_watchdog.pub'), 'utf8').split(' ').slice(0, 2).join(' ');
    expect(forced[0]).toBe(
      `command="${prefix}/opt/cc-self-update/current/packaging/self-update/bin/watchdog-rollback --site /etc/cc-self-update/test/site.env",restrict ${pub} cc-watchdog-rollback-test`,
    );
    expect(readFileSync(path.join(there, 'config/runner.secret'), 'utf8')).toBe(
      readFileSync(path.join(etc(), 'watchdog.secret'), 'utf8'),
    );
    expect(mode(path.join(there, 'config/runner.secret'))).toBe('600');
    expect(readFileSync(path.join(there, 'config/known_hosts'), 'utf8')).toMatch(/^127\.0\.0\.1 ssh-ed25519 /);
    expect(readFileSync(path.join(there, '.env'), 'utf8')).toMatch(/^CCSU_WATCHDOG_BASE=node@sha256:0000$/m);
    expect(existsSync(path.join(there, 'code/deploy-runner/watchdog/main.ts'))).toBe(true);
    // The secret never travels on a command line.
    const secret = readFileSync(path.join(etc(), 'watchdog.secret'), 'utf8').trim();
    expect(readFileSync(path.join(box.state, 'ssh.log'), 'utf8')).not.toContain(secret);
    expect(first.out).not.toContain(secret);

    const removed = box.run(
      path.join(PKG, 'uninstall-watchdog.sh'),
      ['--instance', 'test', '--host', 'watchdog-host', '--dir', there],
      env,
    );
    expect(removed.status, removed.out).toBe(0);
    expect(readFileSync(authorized, 'utf8')).not.toContain('cc-watchdog-rollback-test');
    expect(readFileSync(authorized, 'utf8')).toContain('someone-else');
    expect(existsSync(path.join(there, 'config'))).toBe(false);
  });

  it('with --login-user, keeps root out: an unprivileged key whose one command is sudo of the rollback, from one address', () => {
    expect(install().status).toBe(0);
    fakeSsh();
    const there = path.join(box.dir, 'watchdog-host/cc-watchdog');
    const authorized = path.join(box.dir, 'user_authorized_keys');
    const sudoers = path.join(box.dir, 'sudoers.d');
    mkdirSync(sudoers);
    const hostKey = path.join(box.dir, 'host_key');
    execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', hostKey]);
    const wdConfig = path.join(box.dir, 'watchdog.json');
    writeFileSync(
      wdConfig,
      JSON.stringify({
        watchdogId: 'test-watchdog',
        journalPath: '/state/journal.db',
        runner: { url: 'http://127.0.0.1:7431', clientId: 'watchdog', secretFile: '/config/runner.secret' },
        targets: [
          {
            id: 'cuckcode',
            name: 'This Cuck Code',
            health: [{ kind: 'page', url: 'https://127.0.0.1:47800/__lan/login', contains: 'x' }],
            rollback: { name: 'rollback', argv: ['ssh', 'ccsu-watchdog@127.0.0.1', 'cuckcode', '{jobId}'] },
          },
        ],
      }),
    );
    const env = {
      CCSU_PREFIX: prefix,
      CCSU_AUTHORIZED_KEYS: authorized,
      CCSU_SUDOERS_DIR: sudoers,
      CCSU_HOST_KEY: `${hostKey}.pub`,
    };
    const user = userInfo().username;
    const args = ['--instance', 'test', '--host', 'watchdog-host', '--runner-host', '127.0.0.1', '--config', wdConfig];
    const ran = box.run(
      path.join(PKG, 'install-watchdog.sh'),
      [...args, '--dir', there, '--login-user', user, '--from', '10.20.12.20'],
      env,
    );
    expect(ran.status, ran.out).toBe(0);
    const rollback = `${prefix}/opt/cc-self-update/current/packaging/self-update/bin/watchdog-rollback`;
    const pub = readFileSync(path.join(there, 'config/cc_watchdog.pub'), 'utf8').split(' ').slice(0, 2).join(' ');
    expect(readFileSync(authorized, 'utf8').trim()).toBe(
      `command="sudo -n ${rollback} --site /etc/cc-self-update/test/site.env",from="10.20.12.20",restrict ${pub} cc-watchdog-rollback-test`,
    );
    const rule = readFileSync(path.join(sudoers, 'cc-watchdog-test'), 'utf8');
    expect(rule).toContain(`${user} ALL=(root) NOPASSWD: ${rollback} --site /etc/cc-self-update/test/site.env\n`);
    expect(rule).toContain(`Defaults!${rollback} env_keep += "SSH_ORIGINAL_COMMAND"`);
    // Nothing else is allowed: one command line, exactly that script with this instance's site file.
    expect(rule.split('\n').filter((l) => l.includes('NOPASSWD'))).toHaveLength(1);
    expect(mode(path.join(sudoers, 'cc-watchdog-test'))).toBe('440');
    // A bad --from is refused before anything changes.
    expect(box.run(path.join(PKG, 'install-watchdog.sh'), [...args, '--from', '1.2.3.4" x'], env).status).toBe(2);

    const removed = box.run(
      path.join(PKG, 'uninstall-watchdog.sh'),
      ['--instance', 'test', '--host', 'watchdog-host', '--dir', there, '--login-user', user],
      env,
    );
    expect(removed.status, removed.out).toBe(0);
    expect(existsSync(path.join(sudoers, 'cc-watchdog-test'))).toBe(false);
    expect(readFileSync(authorized, 'utf8')).not.toContain('cc-watchdog-rollback-test');
  });
});
