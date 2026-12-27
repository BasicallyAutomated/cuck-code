/**
 * verify-self-update (PLAN § 7.3, docs/recipes/self-update-your-own-cuck-code.md): the app updating ITSELF from a
 * session, end to end, on a THROWAWAY site of the same host: its own compose project and image repository (both
 * named with "proof"), its own runner instance (cc-deploy-runner@proof) and its own watchdog. It refuses the real
 * site's project, image and target (guardSite), whatever the site file says.
 *
 *   node scripts/verify/self-update.ts --site-file /etc/cc-self-update/proof/site.env \
 *     [--sentinel <a URL another service answers, sampled during the build>] [--watchdog-ctl stdio|none] \
 *     [--only <leg,…>] [--no-mutants] [--keep] [--json <result file>]
 *
 * Run it as root on the runner's host, inside the build slice:
 *   systemd-run --slice=cc-build.slice --wait --collect --pipe -- node scripts/verify/self-update.ts --site-file …
 *
 * It builds its site from nothing and removes it after (--keep leaves it): a repository of THIS tree with one commit
 * per version a leg deploys, the real app built from it (lib/self-update-proof/), the site's runner unit pointed at
 * this tree's runner, and the watchdog on the third machine through `--watchdog-ctl stdio` (lib/self-update-site.ts
 * says the two lines it speaks; the operator's wrapper answers them). Every leg drives the real app, runner and
 * watchdog (lib/self-update-legs.ts).
 *
 * The result file is what the app's clearance reads (`self-update` verify, every leg and mutant passed, a passedAt);
 * install it as the `self.clearanceFile` of the app's deploy settings. A run with --only or --no-mutants never clears.
 *
 * A leg that throws FAILS (never skips), so a run that could not drive a leg can never produce a clearing result.
 */
import { randomBytes } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { ENV_OPENAI_ACCOUNT, LOCAL_PERSON, ProofApp, startProofVendor } from './lib/self-update-app.ts';
import {
  afterDeployed,
  buildFails,
  cardRules,
  clearance,
  fenced,
  gateFails,
  normal,
  notReversible,
  rollbackOntoCapable,
  runnerKilled,
  selfHappy,
  watchdogTakesOver,
  type LegResult,
  type World,
} from './lib/self-update-legs.ts';
import {
  BUILDER_CPU_SHARES,
  CAPS_FORMAT,
  capsHold,
  guardSite,
  p95,
  readSite,
  resultFile,
  scopeHolds,
  SELF_UPDATE_LEGS,
  type Outcome,
  type ProofSite,
} from './lib/self-update-result.ts';
import {
  Authenticator,
  buildOf,
  compose,
  docker,
  noWatchdog,
  prepareSiteFolders,
  ProofRepo,
  removeSite,
  run,
  runnerConfig,
  settingsOf,
  startRunner,
  startSink,
  StatusPage,
  stdioWatchdog,
  watchdogConfig,
  writeEnv,
  type SiteSettings,
} from './lib/self-update-site.ts';

const ROOT = path.resolve(import.meta.dirname, '../..');
const BIN = path.join(ROOT, 'packaging/self-update/bin');

const { values } = parseArgs({
  options: {
    'site-file': { type: 'string' },
    sentinel: { type: 'string' },
    'watchdog-ctl': { type: 'string', default: 'none' },
    only: { type: 'string' },
    json: { type: 'string' },
    keep: { type: 'boolean', default: false },
    'no-mutants': { type: 'boolean', default: false },
  },
});

/** Progress lines go to stderr: stdout carries the watchdog control's requests (`--watchdog-ctl stdio`). */
const say = (line: string): void => {
  process.stderr.write(`${new Date().toISOString().slice(11, 19)} ${line}\n`);
};

/** The site the legs run on, with its first commit (this tree, the version bootstrap started by hand). */
type ProofWorld = World & { readonly first: string; close(): Promise<void> };

interface Leg {
  readonly id: string;
  readonly claim: string;
  run(w: ProofWorld, mutant: string | null): Promise<LegResult>;
}

const sh = (file: string, args: readonly string[], env: Record<string, string> = {}) =>
  spawnSync(file, [...args], { encoding: 'utf8', env: { ...process.env, ...env }, timeout: 3 * 60 * 60_000 });

async function sample(url: string, ms: number, everyMs = 1000): Promise<number[]> {
  const out: number[] = [];
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const started = performance.now();
    try {
      await fetch(url, { signal: AbortSignal.timeout(5000) });
      out.push(performance.now() - started);
    } catch {
      out.push(5000);
    }
    await new Promise((resolve) => setTimeout(resolve, everyMs));
  }
  return out;
}

/**
 * build-capped: the REAL serve image (docker/serve/Dockerfile) of this tree, built by bin/build from the site's
 * repository in the capped builder with an empty npm user config (no private registry), while another service on the
 * host keeps answering. The caps are read as Docker's cgroup driver sets them: in the build slice (cgroupfs), or in
 * the builder's own scope with the low CPU weight (systemd), whose limits are read back from systemd.
 * Control default-builder: the same check on the default builder must fail.
 */
const buildCapped: Leg = {
  id: 'build-capped',
  claim: 'the build runs in the capped builder (and the slice), and the host keeps serving while it does',
  async run(w, mutant) {
    const site = readSite(w.s.siteFile);
    const builder = mutant === 'default-builder' ? 'default' : (site['CCSU_BUILDER'] ?? 'cc-self');
    const driver = sh('docker', ['buildx', 'inspect', builder]).stdout;
    if (!/Driver:\s+docker-container/.test(driver))
      return {
        ok: false,
        evidence: `builder ${builder} is not a docker-container builder, so nothing caps its RUN steps`,
      };
    const memory = site['CCSU_BUILD_MEMORY'] ?? '8g';
    const want = {
      memoryBytes: Number(execFileSync('numfmt', ['--from=iec', memory.toUpperCase()], { encoding: 'utf8' }).trim()),
      cpus: Number(site['CCSU_BUILD_CPUS'] ?? '2'),
      slice: site['CCSU_SLICE'] ?? 'cc-build.slice',
    };
    const cgroupDriver =
      sh('docker', ['info', '-f', '{{.CgroupDriver}}']).stdout.trim() === 'systemd' ? 'systemd' : 'cgroupfs';
    const container = `buildx_buildkit_${builder}0`;
    const caps = sh('docker', ['inspect', '-f', CAPS_FORMAT, container]).stdout;
    if (!capsHold(caps, want, cgroupDriver))
      return { ok: false, evidence: `builder caps are '${caps.trim()}' (${cgroupDriver} driver)` };
    let where = want.slice;
    if (cgroupDriver === 'systemd') {
      const id = sh('docker', ['inspect', '-f', '{{.Id}}', container]).stdout.trim();
      const scope = sh('systemctl', [
        'show',
        `docker-${id}.scope`,
        '-p',
        'MemoryMax',
        '-p',
        'CPUQuotaPerSecUSec',
      ]).stdout;
      if (!scopeHolds(scope, want))
        return { ok: false, evidence: `the builder's scope enforces ${scope.replace(/\n/g, ' ')}` };
      where = `its own scope (systemd driver), cpu-shares ${String(BUILDER_CPU_SHARES)}`;
    }
    const slice = sh('systemctl', ['show', want.slice, '-p', 'MemoryMax', '-p', 'CPUWeight', '-p', 'IOWeight']).stdout;
    if (!/^CPUWeight=10$/m.test(slice) || !/^IOWeight=10$/m.test(slice))
      return { ok: false, evidence: `the slice's weights are not 10: ${slice.replace(/\n/g, ' ')}` };
    // The real image, from the site's repository's first commit (this tree), under its own image name.
    const realImage = `${w.s.image}-real`;
    const siteFile = path.join(w.s.stateDir, 'site-real-build.env');
    writeFileSync(
      siteFile,
      readFileSync(w.s.siteFile, 'utf8')
        .split('\n')
        .filter((l) => !/^CCSU_(DOCKERFILE|IMAGE|KEEP)=/.test(l))
        .concat(['CCSU_DOCKERFILE=docker/serve/Dockerfile', `CCSU_IMAGE=${realImage}`, 'CCSU_KEEP=0', ''])
        .join('\n'),
    );
    const baseline = values.sentinel === undefined ? [] : await sample(values.sentinel, 20_000);
    const started = Date.now();
    const builtP = new Promise<ReturnType<typeof sh>>((resolve) => {
      setImmediate(() => {
        resolve(
          sh(path.join(BIN, 'build'), ['--site', siteFile, '--manual', w.first], {
            NPM_CONFIG_USERCONFIG: '/dev/null',
          }),
        );
      });
    });
    const during = values.sentinel === undefined ? Promise.resolve([] as number[]) : sample(values.sentinel, 120_000);
    const [built, samples] = await Promise.all([builtP, during]);
    const minutes = ((Date.now() - started) / 60_000).toFixed(1);
    for (const tag of sh('docker', ['image', 'ls', realImage, '--format', '{{.Repository}}:{{.Tag}}']).stdout.split(
      '\n',
    ))
      if (tag !== '') sh('docker', ['image', 'rm', tag]);
    rmSync(siteFile, { force: true });
    if (built.status !== 0)
      return { ok: false, evidence: `the build failed: ${(built.stdout + built.stderr).slice(-600)}` };
    const note = `capped (${caps.trim()}, in ${where}); the real serve image built in ${minutes} min with no npm user config`;
    if (values.sentinel === undefined) return { ok: true, evidence: `${note}; no sentinel given` };
    const before = p95(baseline);
    const after = p95(samples);
    if (after > Math.max(2 * before, before + 200))
      return { ok: false, evidence: `the sentinel's p95 went from ${before.toFixed(0)} ms to ${after.toFixed(0)} ms` };
    return { ok: true, evidence: `${note}; sentinel p95 ${before.toFixed(0)} → ${after.toFixed(0)} ms` };
  },
};

const leg = (id: string, claim: string, fn: (w: World, mutant: string | null) => Promise<LegResult>): Leg => ({
  id,
  claim,
  run: fn,
});

/** Every leg, in order (the list in lib/self-update-result.ts names each one's mutants and controls). */
const LEGS: readonly Leg[] = [
  buildCapped,
  leg('self-happy', 'card → build → drain at restart → held through the gate → resumed on v2, told', selfHappy),
  leg('build-fails', 'a commit that does not build is aborted, v1 serves, sessions were never paused', buildFails),
  leg(
    'gate-fails',
    'a never-ready version and a wrong-build version are rolled back; the turn resumes on v1',
    gateFails,
  ),
  leg(
    'not-reversible',
    'cold snapshot, gate fails, restore + v1, rows unchanged, self-deploy.json kept',
    notReversible,
  ),
  leg('after-deployed', 'a not-reversible version failing after deployed is never restored by itself', afterDeployed),
  leg(
    'card-rules',
    'decline, a late accept still deploys, Auto/Bypass pending, no clearance, forged job without a code',
    cardRules,
  ),
  leg(
    'runner-killed',
    'the runner killed mid-build and mid-gate finishes the deploy after systemd restarts it',
    runnerKilled,
  ),
  leg(
    'watchdog-takes-over',
    'a held lock fences the runner; a stopped runner: the watchdog rolls back, once',
    watchdogTakesOver,
  ),
  leg('rollback-onto-capable', 'a failing version rolled back onto a self-update-capable one: it holds, resumes', (w) =>
    rollbackOntoCapable(w),
  ),
];

/** The site from nothing: the repository, v1 built and started by hand, the LAN page, the runner and the watchdog. */
async function bootstrap(s: SiteSettings): Promise<ProofWorld> {
  removeSite(s);
  // A journal from an earlier run is kept, beside: the new run starts its own.
  const kept = path.join(s.stateDir, `journal-before-${new Date().toISOString().replace(/[:.]/g, '')}.db`);
  if (existsSync(s.journal)) {
    spawnSync('sqlite3', [s.journal, `vacuum into '${kept}'`]);
    if (!existsSync(kept)) renameSync(s.journal, kept);
  }
  for (const name of ['journal.db', 'journal.db-wal', 'journal.db-shm'])
    rmSync(path.join(s.stateDir, name), { force: true });
  for (const dir of ['ship', 'snapshots', 'jobs', 'mirror.git', 'mirror.git.in', 'build'])
    rmSync(path.join(s.stateDir, dir), { recursive: true, force: true });
  prepareSiteFolders(s);
  const sink = await startSink(s.lan, s.ports.sink);
  const sinkUrl = `http://${s.lan}:${String(s.ports.sink)}`;
  const vendor = await startProofVendor(s.targetId);
  const token = randomBytes(32).toString('hex');
  const app = new ProofApp(s, token);
  writeEnv(s, { flags: '', grace: '180s', vendorUrl: vendor.baseUrl, token });
  const repo = new ProofRepo(s.repo, s.branch);
  const first = repo.init();
  say(`site: repository ${s.repo} at ${buildOf(first)}; building v1 by hand (bin/build --manual)`);
  run(path.join(BIN, 'build'), ['--site', s.siteFile, '--manual', first]);
  docker('tag', `${s.image}:${buildOf(first)}`, `${s.image}:latest`);
  compose(s, 'up', '-d', '--no-build');
  await app.ready();
  const lan = await app.ok<{ fingerprint?: string }>('PUT', '/v1/lan', {
    enabled: true,
    password: randomBytes(12).toString('hex'),
  });
  if (typeof lan.fingerprint !== 'string') throw new Error('the LAN page reports no certificate fingerprint');
  const pin = `sha256:${lan.fingerprint}`;
  await app.ok('PUT', '/v1/ai-pools', {
    level: 'person',
    ownerId: LOCAL_PERSON,
    accountIds: [ENV_OPENAI_ACCOUNT],
    borrowFrom: null,
  });
  await app.ok('PUT', '/v1/models/chains', {
    role: 'coder',
    featureKey: null,
    entries: [{ modelId: 'openai/gpt-5-mini', requires: ['tools'] }],
  });
  const project = await app.ok<{ id: string }>('POST', '/v1/code/projects', {
    name: 'Proof',
    source: { kind: 'empty' },
  });
  say('site: the runner (this tree) and the watchdog');
  await startRunner(s, runnerConfig(s, { pin, versionCheck: true, planCheck: true, sinkUrl }), null);
  const watchdog = values['watchdog-ctl'] === 'stdio' ? stdioWatchdog() : noWatchdog;
  const codes = new Authenticator(s);
  const w: World = {
    s,
    repo,
    app,
    codes,
    status: new StatusPage(s, codes),
    sink,
    vendor,
    watchdog,
    projectId: project.id,
    pin,
    sinkUrl,
    vendorUrl: vendor.baseUrl,
    flavors: new Map([[first, 'ok']]),
    state: {
      runnerMutant: null,
      versionCheck: true,
      planCheck: true,
      watchdogMutant: 'unset',
      flags: '',
      grace: '180s',
    },
  };
  await watchdog.up(watchdogConfig(s, pin, sinkUrl), null).then(() => (w.state.watchdogMutant = null));
  await fenced(w);
  await app.ok('PUT', '/v1/deploys/settings', {
    runner: {
      url: `http://127.0.0.1:${String(s.runnerPort)}`,
      clientId: 'app',
      secretFile: '/run/cc-deploy/app.secret',
    },
    targets: [],
    self: {
      targetId: s.targetId,
      name: 'This Cuck Code (proof)',
      repo: '/repo',
      branch: s.branch,
      clearanceFile: '/data/self-update-clearance.json',
      requireCode: true,
      buildHost: 'this host',
      buildCaps: '2 CPUs, 8 GiB',
    },
  });
  clearance(w, true);
  return {
    ...w,
    first,
    async close() {
      await vendor.close();
      await sink.close();
    },
  };
}

async function main(): Promise<number> {
  const siteFile = values['site-file'];
  if (siteFile === undefined) {
    say('verify-self-update: --site-file <the proof site file> is required');
    return 2;
  }
  const site = readSite(siteFile);
  const proof: ProofSite = {
    composeProject: site['CCSU_COMPOSE_PROJECT'] ?? '',
    image: site['CCSU_IMAGE'] ?? '',
    targetId: site['CCSU_TARGET_ID'] ?? '',
    dataDir: site['CCSU_DATA_DIR'] ?? '',
  };
  const refused = guardSite(proof);
  if (refused !== null) {
    say(`verify-self-update: refused: ${refused}`);
    return 2;
  }
  if (LEGS.map((l) => l.id).join() !== SELF_UPDATE_LEGS.map((l) => l.id).join())
    throw new Error('the legs here and in self-update-result.ts differ');
  const s = settingsOf(siteFile, site);
  // buildx keeps its builders in the site's Docker config folder (the scripts and the runner's unit use the same).
  if (site['CCSU_DOCKER_CONFIG'] !== undefined) process.env['DOCKER_CONFIG'] = site['CCSU_DOCKER_CONFIG'];
  const only = values.only === undefined ? null : new Set(values.only.split(','));
  const runId = `ccsu${String(process.pid)}${Math.random().toString(36).slice(2, 6)}`;
  const outcomes: Outcome[] = [];
  say(`verify-self-update run ${runId} on ${proof.composeProject} (${proof.image})`);
  const w = await bootstrap(s);
  try {
    for (const one of LEGS) {
      if (only !== null && !only.has(one.id)) continue;
      const spec = SELF_UPDATE_LEGS.find((l) => l.id === one.id);
      const breakers = values['no-mutants']
        ? []
        : [
            ...(spec?.controls ?? []).map((name) => ({ name, id: `control:${name}` })),
            ...(spec?.mutants ?? []).map((name) => ({ name, id: `mutant:${name}` })),
          ];
      for (const { name, id } of [{ name: null, id: `leg:${one.id}` }, ...breakers]) {
        say(`\n▶ ${one.id}${name === null ? `: ${one.claim}` : ` with ${id}`}`);
        let result: LegResult;
        let threw = false;
        try {
          if (one.id !== 'build-capped') await normal(w);
          result = await one.run(w, name);
        } catch (error) {
          threw = true;
          result = { ok: false, evidence: `threw: ${error instanceof Error ? error.message : String(error)}` };
        }
        if (name === null) {
          say(`  ${result.ok ? 'PASS' : 'FAIL'} ${result.evidence}`);
          outcomes.push({ id, passed: result.ok, evidence: result.evidence });
        } else {
          // A mutant (or control) is caught when the leg FAILS under it; a leg that could not be driven (it threw)
          // proves nothing about it.
          const caught = !result.ok && !threw;
          say(
            `  ${name}: ${caught ? 'caught' : threw ? 'NOT JUDGED (the leg threw)' : 'NOT CAUGHT'}: ${result.evidence}`,
          );
          outcomes.push({ id, passed: caught, evidence: result.evidence });
        }
        if (values.json !== undefined)
          writeFileSync(`${values.json}.partial`, `${JSON.stringify(outcomes, null, 2)}\n`, { mode: 0o600 });
      }
    }
  } finally {
    await normal(w).catch(() => undefined);
    if (!values.keep) {
      say('teardown: the site, its images, its runner unit and its watchdog');
      removeSite(s);
      await w.watchdog.down().catch(() => undefined);
      rmSync(s.repo, { recursive: true, force: true });
      rmSync(s.dataDir, { recursive: true, force: true });
      rmSync(path.join(s.stateDir, 'turns'), { recursive: true, force: true });
    }
    await w.close();
  }
  const file = resultFile(runId, outcomes, new Date());
  const failed = outcomes.filter((o) => !o.passed);
  say(
    `\n${String(outcomes.length - failed.length)}/${String(outcomes.length)} outcomes green; ${file.passedAt === '' ? 'this result does NOT clear a self-update' : 'this result clears a self-update'}`,
  );
  if (values.json !== undefined) writeFileSync(values.json, `${JSON.stringify(file, null, 2)}\n`, { mode: 0o600 });
  return file.passedAt === '' ? 1 : 0;
}

if (import.meta.filename === process.argv[1]) {
  main().then(
    (code) => process.exit(code),
    (error: unknown) => {
      process.stderr.write(`${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`);
      process.exit(2);
    },
  );
}
