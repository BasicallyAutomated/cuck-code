/**
 * verify-self-update's throwaway site (scripts/verify/self-update.ts, PLAN § 7.2): everything the legs drive on the
 * runner's host, as root, and nothing of the real site (the verify's guardSite refuses its names first).
 *
 *   ProofRepo   the canonical repository of the proof app: this very tree as its first commit, then one commit per
 *               version a leg deploys (a flavor file and migrations on top: ./self-update-proof/entry.ts reads them)
 *   compose     the proof app's compose project: the REAL app (./self-update-proof/Dockerfile) on host networking,
 *               its data folder, its copy of the runner's client secret, the repository read-only
 *   runner      the site's runner instance (a systemd unit; its ExecStart is pointed at this tree, optionally at a
 *               mutant through ./self-deploy-child.ts) and its config, written from the site file
 *   watchdog    the watchdog on the third machine, through a control channel (`--watchdog-ctl stdio`: requests on
 *               stdout, answers on stdin; the operator's wrapper reaches that machine)
 *   sink        the alert channel both send to, kept in memory
 *
 * Every value comes from the site file (packaging/self-update/site.env.example, plus the CCSU_PROOF_* keys below).
 */
import { execFile, execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { RunnerClient } from '../../../deploy-runner/src/client.ts';
import { readSecretFile } from '../../../deploy-runner/src/config.ts';
import type { JobView, TargetView } from '../../../deploy-runner/src/types.ts';
import { base32Decode, stepAt, totp } from '../../../deploy-runner/status/totp.ts';

export const ROOT = path.resolve(import.meta.dirname, '../../..');
const BIN = path.join(ROOT, 'packaging/self-update/bin');
const NODE = process.execPath;

export const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** `file args` with its output, never through a shell; throws with the tail of the output when it fails. */
export function run(file: string, args: readonly string[], options: { cwd?: string; input?: string } = {}): string {
  const result = spawnSync(file, [...args], {
    encoding: 'utf8',
    cwd: options.cwd,
    input: options.input,
    maxBuffer: 64 * 1024 * 1024,
    timeout: 30 * 60_000,
  });
  if (result.status !== 0)
    throw new Error(
      `${file} ${args.slice(0, 4).join(' ')} exited ${String(result.status)}: ${(result.stdout + result.stderr).slice(-800)}`,
    );
  return result.stdout;
}

export const docker = (...args: string[]): string => run('docker', args);

/** Polls `probe` until it answers non-null, or throws `what` after `ms`. */
export async function until<T>(
  what: string,
  probe: () => T | null | Promise<T | null>,
  ms: number,
  every = 1000,
): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const value = await Promise.resolve(probe()).catch(() => null);
    if (value !== null) return value;
    if (Date.now() > end) throw new Error(`timed out after ${String(Math.round(ms / 1000))} s waiting for ${what}`);
    await sleep(every);
  }
}

export interface SiteSettings {
  readonly siteFile: string;
  readonly targetId: string;
  readonly repo: string;
  readonly branch: string;
  readonly image: string;
  readonly project: string;
  readonly composeDir: string;
  readonly composeFile: string;
  readonly service: string;
  readonly dataDir: string;
  readonly stateDir: string;
  readonly journal: string;
  readonly lock: string;
  readonly appSecretCopy: string;
  readonly secrets: string;
  readonly lan: string;
  readonly ports: {
    readonly page: number;
    readonly preview: number;
    readonly worker: number;
    readonly swarm: number;
    readonly engine: number;
    readonly sink: number;
  };
  readonly runnerUnit: string;
  readonly runnerConfig: string;
  readonly runnerPort: number;
  readonly statusPort: number;
  readonly watchdogRunnerUrl: string;
  readonly watchdogId: string;
  readonly watchdogSsh: string;
  readonly stopTimeout: string;
}

/** The site file's values the legs use (pure). */
export function settingsOf(siteFile: string, site: Readonly<Record<string, string>>): SiteSettings {
  const need = (key: string): string => {
    const value = site[key];
    if (value === undefined || value === '') throw new Error(`the site file does not set ${key}`);
    return value;
  };
  const base = Number(site['CCSU_PROOF_PORT_BASE'] ?? '48800');
  const composeDir = need('CCSU_COMPOSE_DIR');
  const stateDir = need('CCSU_STATE_DIR');
  return {
    siteFile,
    targetId: need('CCSU_TARGET_ID'),
    repo: need('CCSU_REPO'),
    branch: site['CCSU_BRANCH'] ?? 'main',
    image: need('CCSU_IMAGE'),
    project: need('CCSU_COMPOSE_PROJECT'),
    composeDir,
    composeFile: path.resolve(composeDir, (site['CCSU_COMPOSE_FILES'] ?? 'compose.yml').split(':')[0] ?? 'compose.yml'),
    service: site['CCSU_SERVICE'] ?? 'serve',
    dataDir: need('CCSU_DATA_DIR'),
    stateDir,
    journal: need('CCSU_JOURNAL'),
    lock: need('CCSU_LOCK'),
    appSecretCopy: need('CCSU_APP_SECRET_COPY'),
    secrets: need('CCSU_PROOF_SECRETS'),
    lan: need('CCSU_PROOF_LAN_ADDRESS'),
    ports: { page: base, preview: base + 1, worker: base + 2, swarm: base + 3, sink: base + 9, engine: base + 10 },
    runnerUnit: need('CCSU_PROOF_RUNNER_UNIT'),
    runnerConfig: need('CCSU_PROOF_RUNNER_CONFIG'),
    runnerPort: Number(site['CCSU_PROOF_RUNNER_PORT'] ?? '7431'),
    statusPort: Number(site['CCSU_PROOF_STATUS_PORT'] ?? '7432'),
    watchdogRunnerUrl: need('CCSU_PROOF_WATCHDOG_RUNNER_URL'),
    watchdogId: site['CCSU_PROOF_WATCHDOG_ID'] ?? 'watchdog-proof',
    watchdogSsh: need('CCSU_PROOF_WATCHDOG_SSH'),
    stopTimeout: site['CCSU_STOP_TIMEOUT'] ?? '180',
  };
}

// ---------------------------------------------------------------------------------------------- the repository

/** One version of the proof app: what its commit adds on top of this tree. */
export interface Flavor {
  /** ./self-update-proof/entry.ts › flavor: ok, unready, wrongbuild, slow, fades. */
  readonly flavor: string;
  /** New migrations of this version (core, `9NNN_proof_<what>.sql`): their SQL. */
  readonly migrations?: readonly string[];
  /** The image does not build (its Dockerfile ends in a failing step). */
  readonly brokenBuild?: boolean;
}

const PROOF_DIR = 'scripts/verify/lib/self-update-proof';
const MIGRATIONS = 'server/core/db/migrations';

/**
 * The proof's canonical repository: a linear branch whose first commit is this tree, and each later commit the
 * running version's migrations plus one leg's version (so a plan from what runs to it shows only what that leg adds,
 * and a migration a rollback undid is gone again from the next version, never "deleted" from one that ran it).
 */
export class ProofRepo {
  /** commit → its proof migrations (file name → SQL). */
  private readonly migrations = new Map<string, Map<string, string>>();
  private next = 9001;
  private readonly dir: string;
  private readonly branch: string;
  constructor(dir: string, branch: string) {
    this.dir = dir;
    this.branch = branch;
  }

  private git(...args: string[]): string {
    return run('git', [
      '-c',
      'user.email=proof@localhost',
      '-c',
      'user.name=proof',
      '-c',
      `safe.directory=${this.dir}`,
      '-C',
      this.dir,
      ...args,
    ]).trim();
  }

  /** The first commit: this tree (no node_modules, no .git), plus a table of rows the not-reversible legs check. */
  init(): string {
    rmSync(this.dir, { recursive: true, force: true });
    mkdirSync(this.dir, { recursive: true });
    // The tree's own files: git's list, or the list the operator shipped with a copy of the tree that has no .git.
    const listed = path.join(ROOT, '.ccsu-tree-files');
    const files = existsSync(listed)
      ? readFileSync(listed, 'utf8')
      : run('git', ['-C', ROOT, 'ls-files', '-co', '--exclude-standard', '-z']);
    for (const entry of files.split('\0')) {
      if (entry === '.ccsu-tree-files') continue;
      if (entry === '' || !existsSync(path.join(ROOT, entry))) continue;
      mkdirSync(path.dirname(path.join(this.dir, entry)), { recursive: true });
      cpSync(path.join(ROOT, entry), path.join(this.dir, entry));
    }
    const rows = new Map([
      [
        '9000_proof_rows.sql',
        "create table proof_rows (id text primary key, note text not null);\ninsert into proof_rows (id, note) values ('a', 'kept'), ('b', 'kept too');\n",
      ],
    ]);
    this.writeMigrations(rows);
    this.git('init', '-q', '-b', this.branch);
    this.git('add', '-A');
    this.git('commit', '-q', '-m', 'v1: this tree, the self-update-capable app');
    const sha = this.git('rev-parse', 'HEAD');
    this.migrations.set(sha, rows);
    this.publish();
    return sha;
  }

  private writeMigrations(set: ReadonlyMap<string, string>): void {
    const dir = path.join(this.dir, MIGRATIONS);
    for (const file of run('ls', ['-1', dir]).split('\n'))
      if (/^9\d{3}_proof_/.test(file)) rmSync(path.join(dir, file));
    for (const [file, sql] of set) writeFileSync(path.join(dir, file), sql);
  }

  /** A new version on top of the branch: what `running` runs, plus `flavor`. Returns its commit. */
  commit(running: string, subject: string, flavor: Flavor): string {
    const set = new Map(this.migrations.get(running) ?? []);
    for (const sql of flavor.migrations ?? []) {
      set.set(`${String(this.next)}_proof_${subject.replace(/[^a-z0-9]+/g, '_').slice(0, 24)}.sql`, sql);
      this.next += 1;
    }
    this.writeMigrations(set);
    const flavorFile = path.join(this.dir, PROOF_DIR, 'flavor');
    if (flavor.flavor === 'ok') rmSync(flavorFile, { force: true });
    else writeFileSync(flavorFile, `${flavor.flavor}\n`);
    const dockerfile = path.join(this.dir, PROOF_DIR, 'Dockerfile');
    const good = readFileSync(path.join(ROOT, PROOF_DIR, 'Dockerfile'), 'utf8');
    writeFileSync(
      dockerfile,
      flavor.brokenBuild === true ? `${good}RUN echo 'this version does not build' && exit 1\n` : good,
    );
    this.git('add', '-A');
    this.git('commit', '-q', '--allow-empty', '-m', subject);
    const sha = this.git('rev-parse', 'HEAD');
    this.migrations.set(sha, set);
    this.publish();
    return sha;
  }

  /** The commit a build id names (cc-<12 hex>), among the ones made here. */
  commitOf(build: string): string | null {
    for (const sha of this.migrations.keys()) if (`cc-${sha.slice(0, 12)}` === build) return sha;
    return null;
  }

  /** Readable by the unprivileged git that reads it (bin/build's mirror sync) and the app's own user. */
  private publish(): void {
    run('chmod', ['-R', 'a+rX', this.dir]);
  }
}

export const buildOf = (sha: string): string => `cc-${sha.slice(0, 12)}`;

// ---------------------------------------------------------------------------------------------- the compose site

export interface AppEnv {
  /** The proof seams of the app for one run (./self-update-proof/entry.ts › CCSU_PROOF_FLAGS). */
  readonly flags: string;
  /** compose's stop_grace_period (the negative control shortens it). */
  readonly grace: string;
  readonly vendorUrl: string;
  readonly token: string;
}

/** compose.yml of the proof app (host networking, as the real site; its own ports, data and image). */
export function composeYaml(s: SiteSettings): string {
  const p = s.ports;
  return `# THROWAWAY self-update proof site (scripts/verify/self-update.ts): never the real Cuck Code.
name: ${s.project}
services:
  ${s.service}:
    image: ${s.image}:latest
    container_name: ${s.project}-${s.service}
    init: true
    restart: unless-stopped
    stop_grace_period: \${CCSU_PROOF_GRACE:-180s}
    mem_limit: 2g
    memswap_limit: 2g
    cpus: 1
    user: '10001:10001'
    network_mode: host
    environment:
      HOME: /data/home
      HOST: 127.0.0.1
      PORT: '${String(p.engine)}'
      LOCAL_TOKEN: \${CCSU_PROOF_TOKEN:?}
      DATABASE_URL: sqlite:/data/app.db
      PROJECTS_ROOT: /data/projects
      MIGRATE_ON_START: 'true'
      LOG_LEVEL: info
      LAN_PORT: '${String(p.page)}'
      LAN_PREVIEW_PORT: '${String(p.preview)}'
      WORKER_GATEWAY_PORT: '${String(p.worker)}'
      SWARM_PORT: '${String(p.swarm)}'
      LAN_BIND: ${s.lan}
      LOCAL_VAULT_STORE: file
      LOCAL_SANDBOX: 'off'
      OPENAI_API_KEY: sk-proof-key
      OPENAI_BASE_URL: \${CCSU_PROOF_VENDOR:?}
      CCSU_PROOF_FLAGS: \${CCSU_PROOF_FLAGS:-}
    volumes:
      - ./data:/data
      - type: bind
        source: ./run/app.secret
        target: /run/cc-deploy/app.secret
        read_only: true
      - type: bind
        source: ${s.repo}
        target: /repo
        read_only: true
`;
}

export function writeEnv(s: SiteSettings, env: AppEnv): void {
  writeFileSync(
    path.join(s.composeDir, '.env'),
    `CCSU_PROOF_TOKEN=${env.token}\nCCSU_PROOF_VENDOR=${env.vendorUrl}\nCCSU_PROOF_FLAGS=${env.flags}\nCCSU_PROOF_GRACE=${env.grace}\n`,
    { mode: 0o600 },
  );
}

export const compose = (s: SiteSettings, ...args: string[]): string =>
  run('docker', ['compose', '-p', s.project, '-f', s.composeFile, ...args], { cwd: s.composeDir });

/** The running container's id and image id, or null. */
export function serving(
  s: SiteSettings,
): { readonly container: string; readonly image: string; readonly startedAt: string } | null {
  const id = compose(s, 'ps', '-q', '--status', 'running', s.service).trim().split('\n')[0] ?? '';
  if (id === '') return null;
  const [image = '', startedAt = ''] = docker('inspect', '-f', '{{.Image}} {{.State.StartedAt}}', id).trim().split(' ');
  return { container: id, image, startedAt };
}

export const imageId = (ref: string): string | null => {
  const result = spawnSync('docker', ['image', 'inspect', '-f', '{{.Id}}', ref], { encoding: 'utf8' });
  return result.status === 0 ? result.stdout.trim() : null;
};

// ---------------------------------------------------------------------------------------------- the runner

export interface RunnerOptions {
  readonly pin: string;
  readonly versionCheck: boolean;
  readonly planCheck: boolean;
  readonly sinkUrl: string;
}

/** The runner config of the site (deploy-runner/src/config.ts), every command from this tree. */
export function runnerConfig(s: SiteSettings, o: RunnerOptions): unknown {
  const https = (route: string): string => `https://${s.lan}:${String(s.ports.page)}${route}`;
  const pin = { tlsPin: o.pin };
  return {
    runnerId: `${s.targetId}-runner`,
    journalPath: s.journal,
    shipLogDir: path.join(s.stateDir, 'ship'),
    listen: { host: '0.0.0.0', port: s.runnerPort },
    clients: {
      app: { secretFile: path.join(s.secrets, 'app.secret'), role: 'hub' },
      watchdog: { secretFile: path.join(s.secrets, 'watchdog.secret'), role: 'watchdog' },
    },
    watchdog: { quietMs: 60_000 },
    status: {
      host: '127.0.0.1',
      port: s.statusPort,
      secureCookie: false,
      users: [{ name: 'owner', totpSecretFile: path.join(s.secrets, 'owner.totp') }],
    },
    alerts: [{ kind: 'http', url: `${o.sinkUrl}/runner` }],
    targets: [
      {
        id: s.targetId,
        name: 'Self-update proof (throwaway)',
        projectId: null,
        images: [s.image],
        compose: { project: s.project, cwd: s.composeDir, files: [s.composeFile] },
        targetLock: s.lock,
        requireCode: true,
        preGates: [
          { name: 'host-pressure', argv: [path.join(BIN, 'pressure-wait'), '120'], timeoutMs: 180_000 },
          ...(o.planCheck
            ? [
                {
                  name: 'plan-check',
                  argv: [path.join(BIN, 'plan-check'), '{previousVersion}', '{version}', '{planFile}'],
                },
              ]
            : []),
          { name: 'build', argv: [path.join(BIN, 'build'), '{version}', '{jobId}', '{commit}'], timeoutMs: 1_800_000 },
        ],
        snapshot: { name: 'cold-copy', argv: [path.join(BIN, 'snapshot'), '{snapshotPath}'], timeoutMs: 300_000 },
        restore: { name: 'cold-restore', argv: [path.join(BIN, 'restore'), '{snapshotPath}'], timeoutMs: 300_000 },
        snapshotDir: path.join(s.stateDir, 'snapshots'),
        health: {
          timeoutMs: 90_000,
          intervalMs: 2000,
          checks: [
            ...(o.versionCheck ? [{ kind: 'version', url: https('/__lan/build'), field: 'build', ...pin }] : []),
            { kind: 'page', url: https('/__lan/login'), contains: 'id="sign-in"', ...pin },
            { kind: 'read', url: https('/__lan/ready'), contains: '"ready":true', ...pin },
          ],
        },
        rollbackHealthTimeoutMs: 120_000,
        confirmAfterMs: 60_000,
      },
    ],
  };
}

const DROPIN = (s: SiteSettings): string => `/run/systemd/system/${s.runnerUnit}.service.d/zz-proof.conf`;

/**
 * (Re)starts the site's runner from this tree's code: `deploy-runner/main.ts`, or a mutant through
 * ./self-deploy-child.ts. The drop-in lives under /run (gone at the next boot) and is removed by `stopRunner`.
 */
export async function startRunner(s: SiteSettings, config: unknown, mutant: string | null): Promise<void> {
  writeFileSync(s.runnerConfig, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
  const exec =
    mutant === null
      ? `${NODE} ${path.join(ROOT, 'deploy-runner/main.ts')}`
      : `${NODE} ${path.join(ROOT, 'scripts/verify/lib/self-deploy-child.ts')} runner ${s.runnerConfig} ${mutant}`;
  mkdirSync(path.dirname(DROPIN(s)), { recursive: true });
  writeFileSync(
    DROPIN(s),
    `# verify-self-update: this run's runner code (removed when it ends)\n[Service]\nExecStart=\nExecStart=${exec}\nReadWritePaths=${s.composeDir} ${s.dataDir}\n`,
  );
  run('systemctl', ['daemon-reload']);
  run('systemctl', ['restart', s.runnerUnit]);
  const client = hubClient(s);
  await until(
    'the runner to answer',
    async () => (((await client.call('GET', '/v1/targets')) as TargetView[]).length > 0 ? true : null),
    60_000,
  );
}

export function stopRunner(s: SiteSettings): void {
  spawnSync('systemctl', ['stop', s.runnerUnit]);
  rmSync(DROPIN(s), { force: true });
  spawnSync('systemctl', ['daemon-reload']);
}

/** The runner signalled as systemd signals it (the main process only: a build in flight is never killed with it). */
export const signalRunner = (s: SiteSettings, signal: 'SIGKILL' | 'SIGSTOP' | 'SIGCONT'): void => {
  run('systemctl', ['kill', `--signal=${signal}`, '--kill-whom=main', s.runnerUnit]);
};

export const hubClient = (s: SiteSettings): RunnerClient =>
  new RunnerClient({
    baseUrl: `http://127.0.0.1:${String(s.runnerPort)}`,
    clientId: 'app',
    secret: readSecretFile(path.join(s.secrets, 'app.secret')),
  });

export async function job(s: SiteSettings, id: string): Promise<JobView> {
  return (await hubClient(s).call('GET', `/v1/jobs/${id}`)) as JobView;
}

export async function jobs(s: SiteSettings): Promise<JobView[]> {
  return (await hubClient(s).call('GET', `/v1/jobs?target=${s.targetId}&limit=50`)) as JobView[];
}

export const SETTLED = ['deployed', 'succeeded', 'rolled_back', 'aborted', 'failed'];

export async function settledJob(s: SiteSettings, id: string, ms = 20 * 60_000): Promise<JobView> {
  return until(
    `job ${id} to settle`,
    async () => {
      const view = await job(s, id);
      return SETTLED.includes(view.status) ? view : null;
    },
    ms,
    2000,
  );
}

export async function currentBuild(s: SiteSettings): Promise<string | null> {
  const targets = (await hubClient(s).call('GET', '/v1/targets')) as TargetView[];
  return targets.find((t) => t.id === s.targetId)?.currentVersion ?? null;
}

// ---------------------------------------------------------------------------------------------- the person's codes

/** The authenticator the proof's person holds (the site's own owner.totp): each code once, as a person types it. */
export class Authenticator {
  private last = -1;
  private readonly secret: Buffer;
  constructor(s: SiteSettings) {
    this.secret = base32Decode(readFileSync(path.join(s.secrets, 'owner.totp'), 'utf8').trim());
  }

  /** A code of a step no code was used in yet (it waits for the next one when needed). */
  async fresh(): Promise<string> {
    while (stepAt(Date.now()) <= this.last) await sleep(500);
    this.last = stepAt(Date.now());
    return totp(this.secret, Date.now());
  }
}

/** The runner's status page, signed in as the proof's person. */
export class StatusPage {
  private cookie = '';
  private csrf = '';
  private readonly s: SiteSettings;
  private readonly codes: Authenticator;
  constructor(s: SiteSettings, codes: Authenticator) {
    this.s = s;
    this.codes = codes;
  }

  private url(route: string): string {
    return `http://127.0.0.1:${String(this.s.statusPort)}${route}`;
  }

  async signIn(): Promise<void> {
    const form = new URLSearchParams({ user: 'owner', code: await this.codes.fresh() });
    const answer = await fetch(this.url('/login'), { method: 'POST', body: form, redirect: 'manual' });
    const cookie = (answer.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
    if (cookie === '' || !cookie.includes('='))
      throw new Error(`the status page refused the sign-in (${String(answer.status)})`);
    this.cookie = cookie;
    const page = await (await fetch(this.url('/'), { headers: { cookie: this.cookie } })).text();
    this.csrf = /name="csrf" value="([A-Za-z0-9_-]{16,})"/.exec(page)?.[1] ?? '';
    if (this.csrf === '') throw new Error('the status page carries no csrf token');
  }

  async job(id: string): Promise<JobView> {
    return (await (await fetch(this.url(`/api/jobs/${id}`), { headers: { cookie: this.cookie } })).json()) as JobView;
  }

  async rollback(id: string, mode: 'restore' | 'image'): Promise<number> {
    const answer = await fetch(this.url(`/api/jobs/${id}/rollback`), {
      method: 'POST',
      headers: { cookie: this.cookie, 'x-csrf': this.csrf, 'content-type': 'application/json' },
      body: JSON.stringify({ why: `${mode} chosen on the status page (verify-self-update)`, mode }),
    });
    return answer.status;
  }
}

// ---------------------------------------------------------------------------------------------- the alert sink

export interface Received {
  readonly at: number;
  readonly from: string;
  readonly body: string;
}

export function startSink(
  host: string,
  port: number,
): Promise<{ readonly received: Received[]; close(): Promise<void> }> {
  const received: Received[] = [];
  const server: Server = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk: Buffer) => (body += chunk.toString('utf8')));
    request.on('end', () => {
      received.push({ at: Date.now(), from: request.url ?? '/', body });
      response.end('ok');
    });
  });
  return new Promise((resolve) =>
    server.listen(port, host, () => {
      resolve({
        received,
        close: () =>
          new Promise<void>((done) =>
            server.close(() => {
              done();
            }),
          ),
      });
    }),
  );
}

// ---------------------------------------------------------------------------------------------- the watchdog

export interface WatchdogControl {
  up(config: unknown, mutant: string | null): Promise<string>;
  down(): Promise<string>;
}

/** The watchdog's config for the site: it polls the runner and rolls back over its forced-command ssh key. */
export function watchdogConfig(s: SiteSettings, pin: string, sinkUrl: string): unknown {
  const https = (route: string): string => `https://${s.lan}:${String(s.ports.page)}${route}`;
  return {
    watchdogId: s.watchdogId,
    journalPath: '/state/journal.db',
    runner: { url: s.watchdogRunnerUrl, clientId: 'watchdog', secretFile: '/config/runner.secret' },
    pollMs: 10_000,
    quietMs: 60_000,
    alerts: [{ kind: 'http', url: `${sinkUrl}/watchdog` }],
    targets: [
      {
        id: s.targetId,
        name: 'Self-update proof (throwaway)',
        deadlineMs: 1_800_000,
        health: [
          { kind: 'page', url: https('/__lan/login'), contains: 'id="sign-in"', tlsPin: pin },
          { kind: 'read', url: https('/__lan/ready'), contains: '"ready":true', tlsPin: pin },
        ],
        rollback: {
          name: 'rollback',
          timeoutMs: 600_000,
          argv: [
            'ssh',
            '-i',
            '/config/cc_watchdog',
            '-o',
            'BatchMode=yes',
            '-o',
            'IdentitiesOnly=yes',
            '-o',
            'UserKnownHostsFile=/config/known_hosts',
            '-o',
            'StrictHostKeyChecking=yes',
            s.watchdogSsh,
            s.targetId,
            '{jobId}',
          ],
        },
      },
    ],
  };
}

/**
 * The watchdog control over this process's own stdio (`--watchdog-ctl stdio`): a request is one line
 * `@@ctl {"id":…,"op":"watchdog.up"|"watchdog.down","args":…}` on stdout, the answer one line
 * `@@ctl-reply {"id":…,"ok":…,"out":…}` on stdin. The operator's wrapper on a machine that reaches the watchdog's
 * host answers them (docs/recipes/self-update-your-own-cuck-code.md § The proof).
 */
export function stdioWatchdog(): WatchdogControl {
  const waiting = new Map<number, (answer: { ok: boolean; out: string }) => void>();
  let id = 0;
  createInterface({ input: process.stdin }).on('line', (line) => {
    if (!line.startsWith('@@ctl-reply ')) return;
    const answer = JSON.parse(line.slice('@@ctl-reply '.length)) as { id: number; ok: boolean; out: string };
    waiting.get(answer.id)?.(answer);
    waiting.delete(answer.id);
  });
  const ask = (op: string, args: unknown): Promise<string> =>
    new Promise((resolve, reject) => {
      id += 1;
      const mine = id;
      const timer = setTimeout(() => {
        waiting.delete(mine);
        reject(new Error(`no answer to ${op} within 5 minutes`));
      }, 5 * 60_000);
      waiting.set(mine, (answer) => {
        clearTimeout(timer);
        if (answer.ok) resolve(answer.out);
        else reject(new Error(`${op}: ${answer.out}`));
      });
      process.stdout.write(`@@ctl ${JSON.stringify({ id: mine, op, args })}\n`);
    });
  return {
    up: (config, mutant) => ask('watchdog.up', { config, mutant }),
    down: () => ask('watchdog.down', {}),
  };
}

export const noWatchdog: WatchdogControl = {
  up: () => Promise.reject(new Error('no watchdog control (--watchdog-ctl stdio)')),
  down: () => Promise.resolve('none'),
};

// ---------------------------------------------------------------------------------------------- small host helpers

/** Holds the site's target lock in a child (another holder, the way the watchdog's rollback holds it) until released. */
export function holdLock(s: SiteSettings, ms: number): { release(): void; readonly done: Promise<void> } {
  // -o: the lock is flock's own (not inherited by `sleep`), so ending flock releases it.
  const child = execFile('flock', ['-o', '-w', '60', s.lock, 'sleep', String(Math.ceil(ms / 1000))]);
  return {
    release: () => {
      child.kill('SIGKILL');
    },
    done: new Promise((resolve) =>
      child.once('exit', () => {
        resolve();
      }),
    ),
  };
}

/** Whether someone holds the target lock now. */
export const lockHeld = (s: SiteSettings): boolean => spawnSync('flock', ['-n', s.lock, 'true']).status !== 0;

/** A SQLite database (the app's, the runner's journal), read-only from the host (WAL: safe while it is written). */
export function query(file: string, sql: string): Record<string, unknown>[] {
  const script = `import { DatabaseSync } from 'node:sqlite'; const db = new DatabaseSync(process.argv[1], { readOnly: true }); process.stdout.write(JSON.stringify(db.prepare(process.argv[2]).all())); db.close();`;
  return JSON.parse(
    execFileSync(NODE, ['--input-type=module', '-e', script, file, sql], { encoding: 'utf8' }),
  ) as Record<string, unknown>[];
}

export const appDb = (s: SiteSettings): string => path.join(s.dataDir, 'app.db');

/** When the watchdog last polled the runner (the runner's journal), in ms; 0 when it never did. */
export const lastWatched = (s: SiteSettings): number =>
  Number(query(s.journal, "select value from kv where key = 'last_watched_at'")[0]?.['value'] ?? 0);

/** Every proof-made file the site keeps, for the teardown. */
export function removeSite(s: SiteSettings): void {
  spawnSync('docker', ['compose', '-p', s.project, '-f', s.composeFile, 'down', '--remove-orphans', '-t', '30'], {
    cwd: s.composeDir,
  });
  const tags = spawnSync('docker', ['image', 'ls', s.image, '--format', '{{.Repository}}:{{.Tag}}'], {
    encoding: 'utf8',
  }).stdout;
  for (const tag of tags.split('\n').filter((t) => t !== '')) spawnSync('docker', ['image', 'rm', tag]);
  stopRunner(s);
}

export function prepareSiteFolders(s: SiteSettings): void {
  mkdirSync(path.join(s.composeDir, 'run'), { recursive: true });
  rmSync(s.dataDir, { recursive: true, force: true });
  mkdirSync(s.dataDir, { recursive: true });
  run('chown', ['10001:10001', s.dataDir]);
  writeFileSync(s.appSecretCopy, readFileSync(path.join(s.secrets, 'app.secret')), { mode: 0o600 });
  run('chown', ['10001:10001', s.appSecretCopy]);
  chmodSync(s.appSecretCopy, 0o600);
  writeFileSync(s.composeFile, composeYaml(s));
}
