/**
 * The two checks that stand between a forged or stale request and the machine: plan-check (the card's plan must be
 * the plan this host derives for the running build and the target commit) and the watchdog's forced-command
 * rollback (only this target, only a job id, and the runner's own rule: a snapshot is restored only before the job
 * reached `deployed`). The journal is the runner's real one (deploy-runner/src/journal.ts), so a schema change there
 * that breaks the rollback's reading fails here.
 */
import { randomUUID } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Journal } from '../../../deploy-runner/src/journal.ts';
import type { DeployRequest } from '../../../deploy-runner/src/types.ts';
import { BIN, canonicalRepo, sandbox, siteFile, versionOf, type Sandbox } from './harness.ts';

let box: Sandbox;
beforeEach(() => {
  box = sandbox();
});
afterEach(() => {
  box.cleanup();
});

describe('bin/plan-check (a pre-gate of the self target)', () => {
  const setup = () => {
    const r = canonicalRepo(box.dir, box.env);
    const git = (...args: string[]) =>
      execFileSync('git', ['-C', r.repo, '-c', 'user.email=t@localhost', '-c', 'user.name=t', ...args], {
        env: box.env,
        encoding: 'utf8',
      }).trim();
    mkdirSync(path.join(r.repo, 'server/core/db/migrations'), { recursive: true });
    writeFileSync(path.join(r.repo, 'server/core/db/migrations/0002_add.sql'), 'create table added (a text);\n');
    git('add', '-A');
    git('commit', '-q', '-m', 'a migration');
    const to = git('rev-parse', 'HEAD');
    const site = siteFile(box, { CCSU_REPO: r.repo });
    // The running container's image carries the commit it was built from.
    box.addImage('cuckcode-serve:latest', r.head, versionOf(r.head));
    writeFileSync(path.join(box.state, 'container'), 'c0ffee\n');
    writeFileSync(
      path.join(box.state, 'container.image'),
      readFileSync(path.join(box.state, 'images/cuckcode-serve_latest/id'), 'utf8'),
    );
    const planFile = path.join(box.dir, 'plan.json');
    /** The plan file exactly as the runner writes it ({planFile}): the request's own plan and full commits. */
    const check = (
      plan: unknown,
      previous = '',
      self: { from: string; to: string } = { from: r.head, to },
      servedVersion = versionOf(self.from),
    ) => {
      writeFileSync(
        planFile,
        JSON.stringify({
          targetId: 'cuckcode',
          jobId: randomUUID(),
          version: versionOf(to),
          servedVersion,
          self,
          plan,
        }),
      );
      return box.run(path.join(BIN, 'plan-check'), ['--site', site, previous, versionOf(to), planFile]);
    };
    return { ...r, to, check };
  };
  const honest = { schemaSql: '-- core/0002_add\ncreate table added (a text);\n;\n' };

  it("passes the card's plan when this host derives the same one from the running build", () => {
    const { check, head } = setup();
    const ran = check(honest);
    expect(ran.status, ran.out).toBe(0);
    expect(check(honest, versionOf(head)).status).toBe(0);
  });

  it('refuses a forged card (the migration left out: mutant agent-plan-trusted), a hidden schema step, a wrong build', () => {
    const { check, first, head, to } = setup();
    const forged = check({});
    expect(forged.status).toBe(1);
    expect(forged.out).toMatch(/self_plan_differs/);
    expect(forged.out).not.toContain('create table');
    expect(check({ ...honest, dataMigrations: ['m'] }).status).toBe(1);
    expect(check(honest, versionOf(first)).status).toBe(1);
    // The request's running build must be the image's own commit label: a request (and a version check) that both
    // claim an older build would otherwise plan from there.
    const claimsOlder = check(honest, '', { from: first, to });
    expect(claimsOlder.status).toBe(1);
    expect(claimsOlder.out).toMatch(/not the one the running image was built from/);
    // Negative control: the same honest plan with the right commits passes.
    expect(check(honest, '', { from: head, to }).status).toBe(0);
  });

  it('refuses when the running image names no commit (a hand build from before self-update)', () => {
    const { check } = setup();
    box.addImage('cuckcode-serve:chat-1234567', '', '');
    writeFileSync(
      path.join(box.state, 'container.image'),
      readFileSync(path.join(box.state, 'images/cuckcode-serve_chat-1234567/id'), 'utf8'),
    );
    const ran = check(honest);
    expect(ran.status).toBe(1);
    expect(ran.out).toMatch(/names no commit/);
  });
});

describe("bin/watchdog-rollback (the watchdog key's only command)", () => {
  const journalPath = () => path.join(box.dir, 'var/journal.db');
  /**
   * The stage a job got to, with the runner's real step list:
   *   pre-gate     the build is running (nothing past the pre-gates);
   *   snapshotted  the cold snapshot is done (the service is left stopped), tag-rollback not yet;
   *   tagged       tag-rollback is done, nothing that changes what runs has started;
   *   restarted    place-new is done and restart was attempted;
   *   deployed     the forward health gate passed.
   */
  type Stage = 'pre-gate' | 'snapshotted' | 'tagged' | 'restarted' | 'deployed';
  const addJob = (opts: {
    status: 'running' | 'deployed' | 'succeeded' | 'rolling_back';
    stage: Stage;
    snapshot?: string;
    target?: string;
    /** A damaged journal: a change step attempted although tag-rollback never finished. */
    untagged?: boolean;
  }) => {
    const journal = new Journal(journalPath());
    const id = randomUUID();
    const request = {
      targetId: opts.target ?? 'cuckcode',
      version: 'cc-bbbbbbbbbbbb',
      plan: {},
      acceptance: { approvalId: `appr-${id.slice(0, 8)}`, acceptedBy: 'owner', acceptedAt: '2026-11-23T00:00:00Z' },
      unattended: false,
      outOfOffice: false,
    } as DeployRequest;
    const names = [
      'pre-gate:build',
      'record-current',
      ...(opts.snapshot === undefined ? [] : ['snapshot']),
      'tag-rollback',
      'place-new',
      'restart',
      'health-gate',
    ];
    journal.insertJob({
      id,
      request,
      classification: { reversible: opts.snapshot === undefined, reasons: [], changes: [] },
      status: opts.status,
      steps: names.map((name) => ({ name, phase: 'deploy' as const })),
    });
    const ord = (name: string) => names.indexOf(name);
    const finish = (name: string) => {
      journal.startStep(id, ord(name));
      journal.endStep(id, ord(name), 'done', null);
    };
    const order: Stage[] = ['pre-gate', 'snapshotted', 'tagged', 'restarted', 'deployed'];
    const at = order.indexOf(opts.stage);
    journal.startStep(id, ord('pre-gate:build'));
    if (at >= 1) {
      journal.endStep(id, ord('pre-gate:build'), 'done', null);
      finish('record-current');
      if (opts.snapshot !== undefined) {
        finish('snapshot');
        journal.setJobFields(id, { snapshotPath: opts.snapshot });
      }
    }
    if (at >= 2 && opts.untagged !== true) finish('tag-rollback');
    if (at >= 3) {
      finish('place-new');
      journal.startStep(id, ord('restart'));
    }
    if (at >= 4) {
      journal.endStep(id, ord('restart'), 'done', null);
      finish('health-gate');
    }
    journal.close();
    return id;
  };
  const setup = () => {
    const data = path.join(box.dir, 'data');
    mkdirSync(data, { recursive: true });
    writeFileSync(path.join(data, 'cuck.db'), 'v1');
    const site = siteFile(box, {});
    box.addImage('cuckcode-serve:cc-aaaaaaaaaaaa', 'a', 'cc-aaaaaaaaaaaa');
    execFileSync(
      path.join(box.dir, 'fakes/docker'),
      ['tag', 'cuckcode-serve:cc-aaaaaaaaaaaa', 'cuckcode-serve:rollback'],
      { env: box.env },
    );
    box.addImage('cuckcode-serve:latest', 'b', 'cc-bbbbbbbbbbbb');
    writeFileSync(path.join(box.state, 'container'), 'c0ffee\n');
    writeFileSync(path.join(box.state, 'service'), 'running\n');
    const run = (command: string, env: Record<string, string> = {}) =>
      box.run(path.join(BIN, 'watchdog-rollback'), ['--site', site], { SSH_ORIGINAL_COMMAND: command, ...env });
    const latest = () => readFileSync(path.join(box.state, 'images/cuckcode-serve_latest/buildid'), 'utf8');
    const retagged = () => box.dockerLog().includes('tag cuckcode-serve:rollback cuckcode-serve:latest');
    return { data, site, run, latest, retagged };
  };

  it('rolls a reversible job that changed what runs back to :rollback and brings the project up', () => {
    const { run, latest } = setup();
    const job = addJob({ status: 'running', stage: 'restarted' });
    const ran = run(`cuckcode ${job}`);
    expect(ran.status, ran.out).toBe(0);
    expect(latest()).toBe('cc-aaaaaaaaaaaa');
    expect(box.dockerLog()).toContain('tag cuckcode-serve:rollback cuckcode-serve:latest');
    expect(
      box.dockerLog().some((l) => l.includes('compose -p cuckcode -f compose.yml up -d --no-build --remove-orphans')),
    ).toBe(true);
  });

  it('touches no tag and no data for a job still in its pre-gates (:rollback is the deploy before last)', () => {
    const { run, latest, retagged } = setup();
    for (const stage of ['pre-gate', 'tagged'] as const) {
      const job = addJob({ status: 'running', stage });
      const ran = run(`cuckcode ${job}`);
      expect(ran.status, `${stage}: ${ran.out}`).toBe(4);
      expect(ran.out).toMatch(/changed nothing that runs/);
    }
    expect(latest()).toBe('cc-bbbbbbbbbbbb');
    expect(retagged()).toBe(false);
    expect(box.dockerLog().some((l) => / compose .* (up|start|stop) /.test(`${l} `))).toBe(false);
  });

  it('after a cold snapshot and before tag-rollback: restores nothing, retags nothing, starts the stopped service and marks the snapshot stale', () => {
    const { data, site, run, latest, retagged } = setup();
    const snap = path.join(box.dir, 'var/snapshots/s0.snapshot');
    expect(box.run(path.join(BIN, 'snapshot'), ['--site', site, snap]).status).toBe(0);
    expect(box.service()).toBe('stopped');
    writeFileSync(path.join(data, 'cuck.db'), 'v1, not yet touched by the job');
    const job = addJob({ status: 'running', stage: 'snapshotted', snapshot: snap });
    const ran = run(`cuckcode ${job}`);
    expect(ran.status, ran.out).toBe(4);
    expect(retagged()).toBe(false);
    expect(latest()).toBe('cc-bbbbbbbbbbbb');
    expect(readFileSync(path.join(data, 'cuck.db'), 'utf8')).toBe('v1, not yet touched by the job');
    expect(box.service()).toBe('running');
    // A runner that resumes takes a fresh snapshot: this one no longer passes as complete.
    expect(existsSync(path.join(snap, 'COMPLETE'))).toBe(false);
    const fresh = box.run(path.join(BIN, 'snapshot'), ['--site', site, snap]);
    expect(fresh.out).not.toMatch(/already at/);
    expect(readFileSync(path.join(snap, 'cuck.db'), 'utf8')).toBe('v1, not yet touched by the job');
  });

  it("changes nothing when a change step ran but tag-rollback never finished (:rollback is not this job's): a person decides", () => {
    const { run, latest, retagged } = setup();
    const job = addJob({ status: 'running', stage: 'restarted', untagged: true });
    const ran = run(`cuckcode ${job}`);
    expect(ran.status).toBe(3);
    expect(ran.out).toMatch(/never finished tag-rollback/);
    expect(retagged()).toBe(false);
    expect(latest()).toBe('cc-bbbbbbbbbbbb');
  });

  it('refuses another target, a non-UUID, and anything shaped like a command, changing nothing', () => {
    const { run, latest } = setup();
    const job = addJob({ status: 'running', stage: 'restarted' });
    // A job the journal files under another target, asked for under that target: only the site's own id passes.
    const foreign = addJob({ status: 'running', stage: 'restarted', target: 'homelab' });
    for (const command of [
      `homelab ${job}`,
      `homelab ${foreign}`,
      'cuckcode ../../etc',
      `cuckcode ${job}; touch /tmp/x`,
      `cuckcode $(id)`,
      'cuckcode',
      '',
    ]) {
      const ran = run(command);
      expect(ran.status, command).toBe(2);
    }
    expect(latest()).toBe('cc-bbbbbbbbbbbb');
    expect(box.dockerLog()).not.toContain('tag cuckcode-serve:rollback cuckcode-serve:latest');
  });

  it('restores the snapshot first when the job never reached deployed', () => {
    const { data, site, run, latest } = setup();
    const snap = path.join(box.dir, 'var/snapshots/s1.snapshot');
    expect(box.run(path.join(BIN, 'snapshot'), ['--site', site, snap]).status).toBe(0);
    writeFileSync(path.join(data, 'cuck.db'), 'v2 rebuilt');
    const job = addJob({ status: 'rolling_back', stage: 'restarted', snapshot: snap });
    const ran = run(`cuckcode ${job}`);
    expect(ran.status, ran.out).toBe(0);
    expect(readFileSync(path.join(data, 'cuck.db'), 'utf8')).toBe('v1');
    expect(latest()).toBe('cc-aaaaaaaaaaaa');
  });

  it('changes nothing for a not-reversible job that reached deployed (mutant restore-after-deployed): a person chooses', () => {
    const { data, site, run, latest } = setup();
    const snap = path.join(box.dir, 'var/snapshots/s2.snapshot');
    expect(box.run(path.join(BIN, 'snapshot'), ['--site', site, snap]).status).toBe(0);
    writeFileSync(path.join(data, 'cuck.db'), 'v2 with an hour of work');
    const job = addJob({ status: 'rolling_back', stage: 'deployed', snapshot: snap });
    const ran = run(`cuckcode ${job}`);
    expect(ran.status).toBe(3);
    expect(ran.out).toMatch(/a person chooses/);
    expect(readFileSync(path.join(data, 'cuck.db'), 'utf8')).toBe('v2 with an hour of work');
    expect(latest()).toBe('cc-bbbbbbbbbbbb');
  });

  it('leaves a settled job alone, and fails closed on a job the journal does not have', () => {
    const { run, latest } = setup();
    expect(run(`cuckcode ${addJob({ status: 'succeeded', stage: 'deployed' })}`).status).toBe(4);
    expect(run(`cuckcode ${randomUUID()}`).status).toBe(3);
    expect(run(`cuckcode ${addJob({ status: 'running', stage: 'restarted', target: 'other' })}`).status).toBe(2);
    expect(latest()).toBe('cc-bbbbbbbbbbbb');
  });

  it('waits on the target lock another holder has (the half-partition fence), then refuses with 75 and changes nothing', async () => {
    const { data, site, run, latest, retagged } = setup();
    const snap = path.join(box.dir, 'var/snapshots/s3.snapshot');
    expect(box.run(path.join(BIN, 'snapshot'), ['--site', site, snap]).status).toBe(0);
    box.run(path.join(box.dir, 'fakes/docker'), ['compose', 'start', 'serve']);
    writeFileSync(path.join(data, 'cuck.db'), 'v2 rebuilt');
    const job = addJob({ status: 'rolling_back', stage: 'restarted', snapshot: snap });
    // A reversible job too: its rollback calls no bin/restore, so only watchdog-rollback's own lock can stop it.
    const reversible = addJob({ status: 'running', stage: 'restarted' });
    const before = box.dockerLog().length;
    // The runner (or another rollback) holds the lock: as it would over a step while the network is half down.
    const lock = path.join(box.dir, 'var/target.lock');
    const holder = spawn('flock', [lock, 'sleep', '8']);
    await new Promise((resolve) => setTimeout(resolve, 300));
    try {
      const wait = { CCSU_LOCK_WAIT: '1' };
      for (const id of [reversible, job]) {
        const rolled = run(`cuckcode ${id}`, wait);
        expect(rolled.status, rolled.out).toBe(75);
      }
      const snapped = box.run(
        path.join(BIN, 'snapshot'),
        ['--site', site, path.join(box.dir, 'var/snapshots/s4')],
        wait,
      );
      expect(snapped.status, snapped.out).toBe(75);
      const restored = box.run(path.join(BIN, 'restore'), ['--site', site, snap], wait);
      expect(restored.status, restored.out).toBe(75);
    } finally {
      holder.kill();
    }
    // Nothing moved: no docker call at all, the data and the tags as they were, no second snapshot.
    expect(box.dockerLog().length).toBe(before);
    expect(retagged()).toBe(false);
    expect(latest()).toBe('cc-bbbbbbbbbbbb');
    expect(readFileSync(path.join(data, 'cuck.db'), 'utf8')).toBe('v2 rebuilt');
    expect(existsSync(path.join(box.dir, 'var/snapshots/s4'))).toBe(false);
    // The control: with the lock free, the same requests roll back.
    expect(run(`cuckcode ${reversible}`).status).toBe(0);
    expect(retagged()).toBe(true);
    expect(run(`cuckcode ${job}`).status).toBe(0);
    expect(readFileSync(path.join(data, 'cuck.db'), 'utf8')).toBe('v1');
  });
});
