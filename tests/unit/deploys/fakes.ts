/**
 * A pretend deployment for the deploy runner's unit tests: images are ids in a map, `composeUp` makes the target
 * serve whatever `<repo>:latest` points at, and the health endpoints answer from that (a version can be marked
 * broken, so its page never renders). The real-engine proof is scripts/verify/self-deploy.ts.
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { Alert } from '../../../deploy-runner/src/alerts/outbox.ts';
import type { CommandResult, DeployEngine } from '../../../deploy-runner/src/engine.ts';
import { DeployExecutor } from '../../../deploy-runner/src/executor.ts';
import type { HttpGet } from '../../../deploy-runner/src/health.ts';
import { Journal } from '../../../deploy-runner/src/journal.ts';
import type { ShipLog } from '../../../deploy-runner/src/shiplog.ts';
import type { CommandSpec, DeployRequest, TargetConfig } from '../../../deploy-runner/src/types.ts';

export const REPO = 'cc-test/app';

export class FakeSite {
  readonly images = new Map<string, string>();
  serving: string | null = null;
  up = true;
  readonly broken = new Set<string>();
  readonly commands: string[] = [];
  /** Every call that changed the site, with the lock it was made under (`-` for none). */
  readonly locked: string[] = [];
  /** Tag destinations that fail (a test breaks tag-rollback this way). */
  readonly tagFails = new Set<string>();
  composeUps = 0;
  composeStops = 0;
  /** Called on every compose up (a test kills the runner here). */
  onComposeUp: (() => void) | null = null;

  load(version: string): void {
    this.images.set(`${REPO}:${version}`, `sha256:${version.padEnd(12, '0')}`);
  }

  versionOf(id: string | undefined): string | null {
    if (id === undefined) return null;
    for (const [ref, value] of this.images) {
      if (value === id && !ref.endsWith(':latest') && !ref.endsWith(':rollback')) return ref.split(':')[1] ?? null;
    }
    return null;
  }

  engine(): DeployEngine {
    return {
      imageId: (ref) => Promise.resolve(this.images.get(ref) ?? null),
      tag: (source, destination, options) => {
        this.locked.push(`tag ${destination} ${options?.lock ?? '-'}`);
        if (this.tagFails.has(destination)) return Promise.reject(new Error(`cannot tag ${destination}`));
        const id = source.startsWith('sha256:') ? source : this.images.get(source);
        if (id === undefined) return Promise.reject(new Error(`no image ${source}`));
        this.images.set(destination, id);
        return Promise.resolve();
      },
      composeUp: (_compose, options) => {
        this.locked.push(`up ${options?.lock ?? '-'}`);
        this.composeUps += 1;
        this.serving = this.versionOf(this.images.get(`${REPO}:latest`));
        this.onComposeUp?.();
        return Promise.resolve();
      },
      servedImages: () => {
        const id = this.serving === null ? undefined : this.images.get(`${REPO}:${this.serving}`);
        return Promise.resolve(id === undefined ? [] : [id]);
      },
      composeStop: (_compose, options) => {
        this.locked.push(`stop ${options?.lock ?? '-'}`);
        this.composeStops += 1;
        this.serving = null;
        return Promise.resolve();
      },
      run: (command: CommandSpec, vars, options): Promise<CommandResult> => {
        this.locked.push(`run ${command.name} ${options?.lock ?? '-'}`);
        this.commands.push(
          `${command.name} ${command.argv.map((a) => a.replace(/\{(\w+)\}/g, (_w, k: string) => vars[k] ?? '')).join(' ')}`,
        );
        if (command.argv[0] === 'fail') return Promise.resolve({ code: 1, output: 'refused\n' });
        if (command.name === 'snapshot') {
          const path = vars['snapshotPath'] ?? '';
          return import('node:fs').then((fs) => {
            fs.writeFileSync(path, 'snapshot');
            return { code: 0, output: `wrote ${path}\n` };
          });
        }
        return Promise.resolve({ code: 0, output: 'ok\n' });
      },
    };
  }

  http(): HttpGet {
    return (url) => {
      if (!this.up || this.serving === null) return Promise.reject(new Error('connection refused'));
      const healthy = !this.broken.has(this.serving);
      if (url.endsWith('/version'))
        return Promise.resolve({ status: 200, body: JSON.stringify({ version: this.serving }) });
      if (url.endsWith('/login'))
        return Promise.resolve({ status: healthy ? 200 : 502, body: healthy ? '<form id="sign-in">' : 'bad gateway' });
      return Promise.resolve({ status: healthy ? 200 : 500, body: healthy ? '{"items":[]}' : '{}' });
    };
  }
}

export function target(
  overrides: Partial<TargetConfig> = {},
  snapshotDir = mkdtempSync(join(tmpdir(), 'ccdeploy-snap-')),
): TargetConfig {
  return {
    id: 'app',
    name: 'App',
    projectId: null,
    images: [REPO],
    compose: { project: 'cc-test', files: ['/srv/app/compose.yml'], cwd: '/srv/app', services: [] },
    preGates: [{ name: 'version-preflight', argv: ['true'], timeoutMs: 1000 }],
    postRestart: [],
    snapshot: { name: 'snapshot', argv: ['dump', '{snapshotPath}'], timeoutMs: 1000 },
    restore: null,
    snapshotDir,
    requireCode: false,
    targetLock: null,
    health: {
      timeoutMs: 300,
      intervalMs: 10,
      checks: [
        { kind: 'version', url: 'http://app/version', field: 'version' },
        { kind: 'page', url: 'http://app/login', contains: 'sign-in' },
        { kind: 'read', url: 'http://app/api/items', method: 'GET', contains: 'items' },
      ],
    },
    rollbackHealthTimeoutMs: 300,
    confirmAfterMs: 60_000,
    ...overrides,
  };
}

let approvals = 0;
export function request(version: string, overrides: Partial<DeployRequest> = {}): DeployRequest {
  approvals += 1;
  return {
    targetId: 'app',
    version,
    plan: {},
    acceptance: {
      approvalId: `appr-${String(approvals)}-${version}`,
      acceptedBy: 'owner',
      acceptedAt: '2026-11-14T12:00:00.000Z',
    },
    unattended: false,
    outOfOffice: false,
    ...overrides,
  };
}

export const silentShipLog: ShipLog = { write: () => undefined };

export interface Harness {
  readonly site: FakeSite;
  readonly journal: Journal;
  readonly executor: DeployExecutor;
  readonly alerts: Alert[];
  readonly path: string;
}

export function harness(
  options: {
    site?: FakeSite;
    target?: TargetConfig;
    path?: string;
    fence?: { quietMs: number } | null;
    Executor?: typeof DeployExecutor;
    codeUsers?: readonly { readonly name: string; readonly secret: Buffer }[];
  } = {},
): Harness {
  const site = options.site ?? new FakeSite();
  const path = options.path ?? join(mkdtempSync(join(tmpdir(), 'ccdeploy-')), 'journal.db');
  const journal = new Journal(path);
  const alerts: Alert[] = [];
  const Executor = options.Executor ?? DeployExecutor;
  const t = options.target ?? target();
  const executor = new Executor({
    runnerId: 'runner-test',
    journal,
    engine: site.engine(),
    targets: new Map([[t.id, t]]),
    http: site.http(),
    alerts: { raise: (alert) => alerts.push(alert) },
    shipLog: silentShipLog,
    fence: options.fence ?? null,
    log: () => undefined,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, Math.min(ms, 5))),
    jobsDir: join(dirname(path), 'jobs'),
    ...(options.codeUsers === undefined ? {} : { codeUsers: options.codeUsers }),
  });
  return { site, journal, executor, alerts, path };
}
