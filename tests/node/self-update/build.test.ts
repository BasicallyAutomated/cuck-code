/**
 * The self-update build and its gates (packaging/self-update/bin/{build,pressure-wait,locked}, lib/common.sh): the
 * site file is read and never run; a build reads only a commit of the branch, through the capped builder, bakes the
 * build id and the commit label, checks both, is a no-op when the image is already right, and prunes only old build
 * ids; the memory-pressure gate waits and then refuses; the target lock is shared and never waits on itself.
 */
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BIN, canonicalRepo, sandbox, siteFile, versionOf, type Sandbox } from './harness.ts';

let box: Sandbox;
beforeEach(() => {
  box = sandbox();
});
afterEach(() => {
  box.cleanup();
});

describe('the site file is read, never run', () => {
  it('takes a value with spaces literally and runs nothing in it', () => {
    const marker = path.join(box.dir, 'ran');
    const site = siteFile(box, { CCSU_REPO: `$(touch ${marker})`, CCSU_PRESSURE_MAX: '50' });
    const psi = path.join(box.dir, 'psi');
    writeFileSync(psi, 'some avg10=1.00 avg60=0.00 avg300=0.00 total=0\n');
    const ran = box.run(path.join(BIN, 'pressure-wait'), ['--site', site, '0'], { CCSU_PSI_FILE: psi });
    expect(ran.status).toBe(0);
    expect(existsSync(marker)).toBe(false);
    // The negative control: sourcing the same file, as a naive script would, runs it.
    spawnSync('sh', ['-c', `. "$1"`, 'sh', site], { env: box.env });
    expect(existsSync(marker)).toBe(true);
  });

  it('refuses a line that is not CCSU_<NAME>=value', () => {
    const site = siteFile(box, {});
    writeFileSync(site, 'PATH=/tmp/evil\n', { flag: 'a' });
    const ran = box.run(path.join(BIN, 'pressure-wait'), ['--site', site, '0']);
    expect(ran.status).toBe(2);
    expect(ran.out).toMatch(/not a CCSU_<NAME>=value line/);
  });
});

describe('pressure-wait (the build pre-gate)', () => {
  const psi = (avg10: string): string => {
    const file = path.join(box.dir, 'psi');
    writeFileSync(
      file,
      `some avg10=${avg10} avg60=1.00 avg300=1.00 total=1\nfull avg10=0.00 avg60=0.00 avg300=0.00 total=0\n`,
    );
    return file;
  };
  it('goes at or under the threshold, refuses above it after the wait, fails closed without the file', () => {
    const site = siteFile(box, { CCSU_PRESSURE_MAX: '10' });
    const run = (file: string, wait: string) =>
      box.run(path.join(BIN, 'pressure-wait'), ['--site', site, wait], {
        CCSU_PSI_FILE: file,
        CCSU_PRESSURE_STEP: '1',
      });
    expect(run(psi('10.00'), '0').status).toBe(0);
    const busy = run(psi('10.01'), '1');
    expect(busy.status).toBe(1);
    expect(busy.out).toMatch(/the host is busy/);
    expect(run(path.join(box.dir, 'no-such-file'), '0').status).toBe(2);
  });
});

describe('the target lock (bin/locked)', () => {
  it('hands the command CCSU_LOCK_HELD=1, refuses with 75 while another holds it, and never waits on itself', async () => {
    const site = siteFile(box, {});
    mkdirSync(path.join(box.dir, 'var'), { recursive: true });
    const lock = path.join(box.dir, 'var/target.lock');
    const held = box.run(path.join(BIN, 'locked'), ['--site', site, '--', 'sh', '-c', 'echo "held=$CCSU_LOCK_HELD"']);
    expect(held.status).toBe(0);
    expect(held.out).toMatch(/held=1/);
    // Nested: a locked script calling another locked script does not deadlock.
    const nested = box.run(path.join(BIN, 'locked'), [
      '--site',
      site,
      '--wait',
      '2',
      '--',
      path.join(BIN, 'locked'),
      '--site',
      site,
      '--wait',
      '2',
      '--',
      'true',
    ]);
    expect(nested.status).toBe(0);
    // The negative control: without the marker, the same nesting waits on itself and gives up.
    const naive = spawnSync('flock', ['-w', '1', lock, 'flock', '-w', '1', '-E', '75', lock, 'true']);
    expect(naive.status).toBe(75);
    // Another holder: refused with 75 after --wait.
    const holder = spawn('flock', [lock, 'sleep', '5']);
    await new Promise((resolve) => setTimeout(resolve, 300));
    const busy = box.run(path.join(BIN, 'locked'), ['--site', site, '--wait', '1', '--', 'true']);
    holder.kill();
    expect(busy.status).toBe(75);
  });
});

describe('build (the runner pre-gate that makes the image)', () => {
  const setup = (extra: Record<string, string> = {}) => {
    const r = canonicalRepo(box.dir, box.env);
    const site = siteFile(box, { CCSU_REPO: r.repo, ...extra });
    return { ...r, site, build: (...args: string[]) => box.run(path.join(BIN, 'build'), ['--site', site, ...args]) };
  };

  it('builds a commit of main in the capped builder, from a context on local disk, with the id and label baked', () => {
    const { head, build } = setup();
    const v = versionOf(head);
    const ran = build(v, 'job-1');
    expect(ran.out).toMatch(new RegExp(`built cuckcode-serve:${v} \\(${head}\\)`));
    expect(ran.status).toBe(0);
    const buildx = box.dockerLog().find((l) => l.startsWith('buildx build'));
    expect(buildx).toBeDefined();
    expect(buildx).toContain('--builder cc-self');
    expect(buildx).toContain(`--build-arg CUCK_BUILD_ID=${v}`);
    expect(buildx).toContain(`--label org.cuckcode.commit=${head}`);
    expect(buildx).toContain('--platform linux/amd64');
    expect(buildx).toContain(`-t cuckcode-serve:${v}`);
    expect(buildx).toContain(path.join(box.dir, 'var/build', head));
    // The archive and the cleanup ran in the build slice at the lowest priority; the context is gone afterwards.
    const slice = box.systemdRunLog();
    expect(
      slice.some(
        (l) => l.includes('--slice=cc-build.slice -p Nice=19 -p IOSchedulingClass=idle') && l.includes('archive'),
      ),
    ).toBe(true);
    expect(existsSync(path.join(box.dir, 'var/build', head))).toBe(false);
    // The checks: the label, and the id the image itself reports.
    expect(
      box.dockerLog().some((l) => l.startsWith(`run --rm --network none --entrypoint node cuckcode-serve:${v}`)),
    ).toBe(true);
  });

  it('is a pass with no build when the image is already right (a runner restarted mid-build)', () => {
    const { head, build } = setup();
    const v = versionOf(head);
    expect(build(v).status).toBe(0);
    const before = box.dockerLog().filter((l) => l.startsWith('buildx build')).length;
    const again = build(v);
    expect(again.status).toBe(0);
    expect(again.out).toMatch(/already built/);
    expect(box.dockerLog().filter((l) => l.startsWith('buildx build')).length).toBe(before);
  });

  it('refuses a commit that is not on main, a malformed id, and changes nothing', () => {
    const { side, build } = setup();
    // A side branch never even reaches root's mirror (only main is copied in).
    const off = build(versionOf(side));
    expect(off.status).not.toBe(0);
    expect(off.out).toMatch(/names no single commit on main/);
    expect(build('cc-nothex').status).toBe(2);
    expect(build('latest').status).toBe(2);
    expect(box.dockerLog().some((l) => l.startsWith('buildx build'))).toBe(false);
  });

  it('refuses a commit that WAS on main once main was rewritten without it (mutant not-on-main-accepted)', () => {
    const { head, first, repo, build } = setup();
    const v = versionOf(head);
    expect(build(v).status).toBe(0);
    // main is rewritten (an agent force-pushes): the old head stays in root's mirror, but is no longer on main.
    const git = (...args: string[]) =>
      execFileSync('git', ['-C', repo, '-c', 'user.email=t@localhost', '-c', 'user.name=t', ...args], {
        env: box.env,
        encoding: 'utf8',
      }).trim();
    git('reset', '-q', '--hard', first);
    writeFileSync(path.join(repo, 'README.md'), 'rewritten\n');
    git('commit', '-q', '-am', 'rewritten');
    const again = build(v);
    expect(again.status).not.toBe(0);
    expect(again.out).toMatch(/is not on main/);
  });

  it('never runs git as root in the canonical repository: a filter driver planted in its config runs nowhere', () => {
    const { repo, site } = setup();
    const marker = path.join(box.dir, 'PWNED');
    const git = (...args: string[]) =>
      execFileSync('git', ['-C', repo, '-c', 'user.email=t@localhost', '-c', 'user.name=t', ...args], {
        env: box.env,
        encoding: 'utf8',
      }).trim();
    // What an agent in the container can do: a smudge filter in .git/config and a committed `* filter=x`, plus
    // diff.external and core.fsmonitor for good measure.
    git('config', 'filter.x.smudge', `sh -c 'touch "${marker}"; cat'`);
    git('config', 'filter.x.clean', 'cat');
    git('config', 'filter.x.required', 'true');
    git('config', 'diff.external', `sh -c 'touch "${marker}"'`);
    git('config', 'core.fsmonitor', `sh -c 'touch "${marker}"'`);
    writeFileSync(path.join(repo, '.gitattributes'), '* filter=x\n');
    git('add', '.gitattributes');
    git('commit', '-q', '-m', 'attributes');
    const head = git('rev-parse', 'HEAD');
    rmSync(marker, { force: true });
    // The negative control: the old way (git archive in the repository, trusted by safe.directory) runs the filter.
    spawnSync('sh', ['-c', 'git -c "safe.directory=$1" -C "$1" archive --format=tar HEAD >/dev/null', 'sh', repo], {
      env: box.env,
    });
    expect(existsSync(marker)).toBe(true);
    rmSync(marker);
    // The build: through the unprivileged bundle and root's own mirror, nothing of that config applies, and neither
    // does any config in the runner's own environment, a global file or GIT_CONFIG_* (lib/git-clean starts git with an
    // empty environment).
    const global = path.join(box.dir, 'global.gitconfig');
    writeFileSync(global, `[filter "x"]\n\tsmudge = sh -c 'touch "${marker}"; cat'\n\trequired = true\n`);
    const ran = box.run(path.join(BIN, 'build'), ['--site', site, versionOf(head)], {
      GIT_CONFIG_GLOBAL: global,
      GIT_CONFIG_COUNT: '2',
      GIT_CONFIG_KEY_0: 'filter.x.smudge',
      GIT_CONFIG_VALUE_0: `sh -c 'touch "${marker}"; cat'`,
      GIT_CONFIG_KEY_1: 'filter.x.required',
      GIT_CONFIG_VALUE_1: 'true',
    });
    expect(ran.status, ran.out).toBe(0);
    expect(existsSync(marker)).toBe(false);
    expect(box.dockerLog().some((l) => l.startsWith('buildx build'))).toBe(true);
    // Every git that touched the repository ran boxed as the unprivileged user, never as root.
    const boxed = box.systemdRunLog().filter((l) => l.includes(`-C ${repo}`));
    expect(boxed.length).toBeGreaterThan(0);
    for (const line of boxed) {
      expect(line).toContain('-p User=');
      expect(line).toContain('-p PrivateNetwork=yes');
      expect(line).toMatch(/ git -c safe\.directory=.* -C .* (rev-parse|bundle create) /);
    }
    // And the mirror is root's own: its config names no filter, diff or fsmonitor.
    const mirrorConfig = readFileSync(path.join(box.dir, 'var/mirror.git/config'), 'utf8');
    expect(mirrorConfig).not.toMatch(/filter|external|fsmonitor/);
  });

  it('refuses a mirror that is not private to its owner, and a mirror inside the repository', () => {
    const { head, repo, site, build } = setup();
    expect(build(versionOf(head)).status).toBe(0);
    chmodSync(path.join(box.dir, 'var/mirror.git/config'), 0o664);
    const open = build(versionOf(head));
    expect(open.status).not.toBe(0);
    expect(open.out).toMatch(/writable by others/);
    writeFileSync(site, `CCSU_MIRROR=${path.join(repo, '.git/m.git')}\n`, { flag: 'a' });
    const inside = build(versionOf(head));
    expect(inside.status).toBe(2);
    expect(inside.out).toMatch(/cannot be inside the canonical repository/);
  });

  it('fails when the build fails (mutant build-exit-ignored, with the image check also gone) or the image reports another build id', () => {
    const { head, site } = setup();
    const v = versionOf(head);
    const failed = box.run(path.join(BIN, 'build'), ['--site', site, v], { FAKE_BUILD_FAIL: '1' });
    expect(failed.status).not.toBe(0);
    expect(failed.out).not.toMatch(/^built /m);
    const wrong = box.run(path.join(BIN, 'build'), ['--site', site, v], { FAKE_BAKED: 'cc-000000000000' });
    expect(wrong.status).not.toBe(0);
    expect(wrong.out).toMatch(/reports build id/);
  });

  it('builds by hand from a ref (--manual), naming the build id itself', () => {
    const { head, build } = setup();
    const ran = build('--manual', 'main');
    expect(ran.status).toBe(0);
    expect(ran.out).toContain(`built cuckcode-serve:${versionOf(head)}`);
  });

  it('prunes old build ids only: keeps the newest five, the one :latest and :rollback point at, and other tags', () => {
    const { head, build } = setup({ CCSU_KEEP: '2' });
    box.addImage('cuckcode-serve:chat-aaaaaaa', '', '');
    const old = ['cc-111111111111', 'cc-222222222222', 'cc-333333333333', 'cc-444444444444'];
    for (const tag of old) box.addImage(`cuckcode-serve:${tag}`, 'x', tag);
    // :rollback points at the oldest build id.
    spawnSync(
      path.join(box.dir, 'fakes/docker'),
      ['tag', 'cuckcode-serve:cc-111111111111', 'cuckcode-serve:rollback'],
      {
        env: box.env,
      },
    );
    expect(build(versionOf(head)).status).toBe(0);
    const removed = box.dockerLog().filter((l) => l.startsWith('image rm'));
    expect(removed).toEqual(['image rm cuckcode-serve:cc-222222222222']);
    expect(removed.join(' ')).not.toContain('chat-');
    expect(removed.join(' ')).not.toContain(versionOf(head));
  });
});
