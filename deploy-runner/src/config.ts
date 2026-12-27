/**
 * The deploy runner's configuration: a JSON file the operator writes (`CC_DEPLOY_CONFIG`). Targets, commands and
 * health checks live HERE, never in a request: the hub names a target and a version, the runner decides what that
 * means. Secrets are files (mode 0600), named by path, never inline.
 *
 *   {
 *     "runnerId": "deploys-1", "journalPath": "/var/lib/cc-deploy/journal.db", "shipLogDir": "/var/lib/cc-deploy/ship",
 *     "listen": { "host": "0.0.0.0", "port": 7421 },
 *     "clients": { "hub": { "secretFile": "/etc/cc-deploy/hub.secret", "role": "hub" },
 *                  "watchdog": { "secretFile": "/etc/cc-deploy/watchdog.secret", "role": "watchdog" } },
 *     "watchdog": { "quietMs": 60000 },
 *     "audit": { "url": "https://hub.example/v1/deploys/runner-audit", "clientId": "hub" },
 *     "status": { "host": "0.0.0.0", "port": 7422, "secureCookie": false,
 *                 "users": [{ "name": "owner", "totpSecretFile": "/etc/cc-deploy/owner.totp" }] },
 *     "alerts": [{ "kind": "http", "url": "https://push.example/topic" }],
 *     "targets": [ … TargetConfig … ]
 *   }
 *
 * A target may add `restore` (puts `{snapshotPath}` back), `requireCode` (the person's authenticator code on every
 * request, checked against the status users), `targetLock` (a flock file shared with the watchdog's rollback) and a
 * `tlsPin` on any health check; `audit` may carry a `tlsPin` too. `jobsDir` (default `jobs/` beside the journal) holds
 * the `{planFile}` a command is handed. docs/deploy-runner.md § Configuration.
 */
import { readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { anyObject, exactObject, int, oneOf, RequestError, str } from '../../runner/src/strict.ts';
import { parseAlerts, type AlertChannelConfig } from './alerts/config.ts';
import { CLIENT_ID } from './channel.ts';
import { parseTlsPin } from './tls-pin.ts';
import type { CommandSpec, HealthCheck, TargetConfig } from './types.ts';

export const TARGET_ID = /^[a-z][a-z0-9-]{1,39}$/;
/** An image repository (no tag: the runner owns the tags it moves). */
export const IMAGE_REPO = /^[a-z0-9][a-z0-9._/-]{0,127}$/;
/** A version tag a deploy moves to `:latest`. `latest` and `rollback` are the runner's own and never a version. */
export const VERSION = /^(?!latest$|rollback$)[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const NAME = /^[a-z][a-z0-9._:-]{0,47}$/;
const ANY = /^[\s\S]+$/;
const PATH = /^\/[^\0]*$/;
const URL_PATTERN = /^https?:\/\/[^\s]+$/;
const MINUTE = 60_000;

export type ClientRole = 'hub' | 'watchdog';

export interface StatusUser {
  readonly name: string;
  readonly totpSecretFile: string;
}

export interface RunnerConfig {
  readonly runnerId: string;
  readonly journalPath: string;
  readonly shipLogDir: string;
  /** Per-job files a command is handed (`{planFile}`), 0700; default `jobs/` beside the journal. */
  readonly jobsDir: string;
  readonly listen: { readonly host: string; readonly port: number };
  readonly clients: ReadonlyMap<string, { readonly secretFile: string; readonly role: ClientRole }>;
  /** Forward progress needs the watchdog to have polled within half of `quietMs` (the fence); null: no watchdog. */
  readonly watchdog: { readonly quietMs: number } | null;
  /** Where status-page actions are copied into the app's audit, once it answers. */
  readonly audit: { readonly url: string; readonly clientId: string; readonly tlsPin?: string } | null;
  readonly status: {
    readonly host: string;
    readonly port: number;
    readonly secureCookie: boolean;
    readonly users: readonly StatusUser[];
  } | null;
  readonly alerts: readonly AlertChannelConfig[];
  readonly targets: ReadonlyMap<string, TargetConfig>;
}

function command(value: unknown, where: string): CommandSpec {
  const record = exactObject(value, where, ['name', 'argv'], ['timeoutMs', 'cwd']);
  const argv = record['argv'];
  if (!Array.isArray(argv) || argv.length === 0 || argv.length > 64) {
    throw new RequestError('invalid', `${where}.argv: expected 1 to 64 strings`);
  }
  return {
    name: str(record['name'], `${where}.name`, NAME),
    argv: argv.map((part, i) => str(part, `${where}.argv[${String(i)}]`, ANY, 4096)),
    timeoutMs:
      record['timeoutMs'] === undefined
        ? 10 * MINUTE
        : int(record['timeoutMs'], `${where}.timeoutMs`, 100, 6 * 60 * MINUTE),
    ...(record['cwd'] === undefined ? {} : { cwd: str(record['cwd'], `${where}.cwd`, PATH, 1024) }),
  };
}

/** An optional `tlsPin` beside a URL: a valid pin, and only on an https URL (a pin on plain HTTP pins nothing). */
export function tlsPinOf(raw: unknown, url: string, where: string): { tlsPin?: string } {
  if (raw === undefined) return {};
  const pin = str(raw, `${where}.tlsPin`, /^sha256[/:][A-Za-z0-9+/=:]{40,100}$/, 120);
  if (parseTlsPin(pin) === null)
    throw new RequestError('invalid', `${where}.tlsPin: sha256/<base64 of 32 bytes> or sha256:<64 hex>`);
  if (!url.startsWith('https://')) throw new RequestError('invalid', `${where}.tlsPin: only on an https URL`);
  return { tlsPin: pin };
}

/** One health check (also the watchdog's, which leaves out `version`). */
export function healthCheck(
  value: unknown,
  where: string,
  kinds: readonly HealthCheck['kind'][] = ['version', 'page', 'read'],
): HealthCheck {
  const kind = oneOf(anyObject(value, where)['kind'], `${where}.kind`, kinds);
  if (kind === 'version') {
    const r = exactObject(value, where, ['kind', 'url', 'field'], ['tlsPin']);
    const url = str(r['url'], `${where}.url`, URL_PATTERN, 1024);
    return {
      kind,
      url,
      field: str(r['field'], `${where}.field`, /^[A-Za-z0-9_.]+$/, 128),
      ...tlsPinOf(r['tlsPin'], url, where),
    };
  }
  if (kind === 'page') {
    const r = exactObject(value, where, ['kind', 'url', 'contains'], ['tlsPin']);
    const url = str(r['url'], `${where}.url`, URL_PATTERN, 1024);
    return {
      kind,
      url,
      contains: str(r['contains'], `${where}.contains`, ANY, 512),
      ...tlsPinOf(r['tlsPin'], url, where),
    };
  }
  const r = exactObject(value, where, ['kind', 'url', 'contains'], ['method', 'body', 'tlsPin']);
  const url = str(r['url'], `${where}.url`, URL_PATTERN, 1024);
  return {
    kind,
    url,
    method: r['method'] === undefined ? 'GET' : oneOf(r['method'], `${where}.method`, ['GET', 'POST'] as const),
    contains: str(r['contains'], `${where}.contains`, ANY, 512),
    ...(r['body'] === undefined ? {} : { body: str(r['body'], `${where}.body`, ANY, 16_384) }),
    ...tlsPinOf(r['tlsPin'], url, where),
  };
}

function strings(value: unknown, where: string, pattern: RegExp, min: number): string[] {
  if (!Array.isArray(value) || value.length < min || value.length > 32) {
    throw new RequestError('invalid', `${where}: expected ${String(min)} to 32 values`);
  }
  return value.map((v, i) => str(v, `${where}[${String(i)}]`, pattern, 1024));
}

export function parseTarget(value: unknown, where: string): TargetConfig {
  const r = exactObject(
    value,
    where,
    ['id', 'name', 'images', 'compose', 'health'],
    [
      'projectId',
      'preGates',
      'postRestart',
      'snapshot',
      'restore',
      'snapshotDir',
      'rollbackHealthTimeoutMs',
      'confirmAfterMs',
      'requireCode',
      'targetLock',
    ],
  );
  const compose = exactObject(r['compose'], `${where}.compose`, ['project', 'files', 'cwd'], ['services']);
  const health = exactObject(r['health'], `${where}.health`, ['checks'], ['timeoutMs', 'intervalMs']);
  const rawChecks = health['checks'];
  if (!Array.isArray(rawChecks)) throw new RequestError('invalid', `${where}.health.checks: expected a list`);
  const checks = rawChecks.map((c, i) => healthCheck(c, `${where}.health.checks[${String(i)}]`));
  for (const kind of ['version', 'page', 'read'] as const) {
    if (!checks.some((c) => c.kind === kind)) {
      throw new RequestError(
        'invalid',
        `${where}.health.checks: needs a '${kind}' check (the gate is never just "the container is up")`,
      );
    }
  }
  const list = (key: string): CommandSpec[] => {
    const v = r[key];
    if (v === undefined) return [];
    if (!Array.isArray(v)) throw new RequestError('invalid', `${where}.${key}: expected a list`);
    return v.map((c, i) => command(c, `${where}.${key}[${String(i)}]`));
  };
  const snapshot =
    r['snapshot'] === undefined || r['snapshot'] === null ? null : command(r['snapshot'], `${where}.snapshot`);
  if (snapshot !== null && !snapshot.argv.some((a) => a.includes('{snapshotPath}'))) {
    throw new RequestError('invalid', `${where}.snapshot: its argv must write to {snapshotPath}`);
  }
  const restore =
    r['restore'] === undefined || r['restore'] === null ? null : command(r['restore'], `${where}.restore`);
  if (restore !== null) {
    if (snapshot === null) throw new RequestError('invalid', `${where}.restore: needs a snapshot command to restore`);
    if (!restore.argv.some((a) => a.includes('{snapshotPath}')))
      throw new RequestError('invalid', `${where}.restore: its argv must read {snapshotPath}`);
  }
  if (r['requireCode'] !== undefined && typeof r['requireCode'] !== 'boolean')
    throw new RequestError('invalid', `${where}.requireCode: true or false`);
  return {
    id: str(r['id'], `${where}.id`, TARGET_ID),
    name: str(r['name'], `${where}.name`, ANY, 120),
    projectId:
      r['projectId'] === undefined || r['projectId'] === null
        ? null
        : str(r['projectId'], `${where}.projectId`, /^[A-Za-z0-9_-]{1,64}$/),
    images: strings(r['images'], `${where}.images`, IMAGE_REPO, 1),
    compose: {
      project: str(compose['project'], `${where}.compose.project`, /^[a-z0-9][a-z0-9_-]{0,62}$/),
      files: strings(compose['files'], `${where}.compose.files`, PATH, 1),
      cwd: str(compose['cwd'], `${where}.compose.cwd`, PATH, 1024),
      services:
        compose['services'] === undefined
          ? []
          : strings(compose['services'], `${where}.compose.services`, /^[a-z0-9][a-z0-9_.-]{0,62}$/, 0),
    },
    preGates: list('preGates'),
    postRestart: list('postRestart'),
    snapshot,
    restore,
    requireCode: r['requireCode'] === true,
    targetLock:
      r['targetLock'] === undefined || r['targetLock'] === null
        ? null
        : str(r['targetLock'], `${where}.targetLock`, PATH, 1024),
    snapshotDir:
      r['snapshotDir'] === undefined
        ? '/var/lib/cc-deploy/snapshots'
        : str(r['snapshotDir'], `${where}.snapshotDir`, PATH, 1024),
    health: {
      checks,
      timeoutMs:
        health['timeoutMs'] === undefined
          ? 5 * MINUTE
          : int(health['timeoutMs'], `${where}.health.timeoutMs`, 1000, 60 * MINUTE),
      intervalMs:
        health['intervalMs'] === undefined
          ? 2000
          : int(health['intervalMs'], `${where}.health.intervalMs`, 100, MINUTE),
    },
    rollbackHealthTimeoutMs:
      r['rollbackHealthTimeoutMs'] === undefined
        ? 5 * MINUTE
        : int(r['rollbackHealthTimeoutMs'], `${where}.rollbackHealthTimeoutMs`, 1000, 60 * MINUTE),
    confirmAfterMs:
      r['confirmAfterMs'] === undefined
        ? 15 * MINUTE
        : int(r['confirmAfterMs'], `${where}.confirmAfterMs`, 0, 24 * 60 * MINUTE),
  };
}

export function parseConfig(value: unknown): RunnerConfig {
  const r = exactObject(
    value,
    'config',
    ['runnerId', 'journalPath', 'shipLogDir', 'listen', 'clients', 'targets'],
    ['watchdog', 'audit', 'status', 'alerts', 'jobsDir'],
  );
  const listen = exactObject(r['listen'], 'config.listen', ['host', 'port']);
  const clients = new Map<string, { secretFile: string; role: ClientRole }>();
  for (const [id, raw] of Object.entries(anyObject(r['clients'], 'config.clients'))) {
    str(id, 'config.clients key', CLIENT_ID);
    const c = exactObject(raw, `config.clients.${id}`, ['secretFile', 'role']);
    clients.set(id, {
      secretFile: str(c['secretFile'], `config.clients.${id}.secretFile`, PATH, 1024),
      role: oneOf(c['role'], `config.clients.${id}.role`, ['hub', 'watchdog'] as const),
    });
  }
  const rawTargets = r['targets'];
  if (!Array.isArray(rawTargets)) throw new RequestError('invalid', 'config.targets: expected a list');
  const targets = new Map<string, TargetConfig>();
  rawTargets.forEach((t, i) => {
    const target = parseTarget(t, `config.targets[${String(i)}]`);
    if (targets.has(target.id)) throw new RequestError('invalid', `config.targets: '${target.id}' twice`);
    targets.set(target.id, target);
  });
  let status: RunnerConfig['status'] = null;
  if (r['status'] !== undefined && r['status'] !== null) {
    const s = exactObject(r['status'], 'config.status', ['host', 'port', 'users'], ['secureCookie']);
    const users = s['users'];
    if (!Array.isArray(users) || users.length === 0)
      throw new RequestError('invalid', 'config.status.users: at least one');
    status = {
      host: str(s['host'], 'config.status.host', /^(?:[0-9a-fA-F.:]+|localhost)$/, 64),
      port: int(s['port'], 'config.status.port', 0, 65_535),
      secureCookie: s['secureCookie'] === true,
      users: users.map((u, i) => {
        const user = exactObject(u, `config.status.users[${String(i)}]`, ['name', 'totpSecretFile']);
        return {
          name: str(user['name'], `config.status.users[${String(i)}].name`, /^[a-z][a-z0-9_-]{0,31}$/),
          totpSecretFile: str(user['totpSecretFile'], `config.status.users[${String(i)}].totpSecretFile`, PATH, 1024),
        };
      }),
    };
  }
  let audit: RunnerConfig['audit'] = null;
  if (r['audit'] !== undefined && r['audit'] !== null) {
    const a = exactObject(r['audit'], 'config.audit', ['url', 'clientId'], ['tlsPin']);
    const clientId = str(a['clientId'], 'config.audit.clientId', CLIENT_ID);
    if (clients.get(clientId)?.role !== 'hub')
      throw new RequestError('invalid', 'config.audit.clientId: must be a hub client');
    const url = str(a['url'], 'config.audit.url', URL_PATTERN, 1024);
    audit = { url, clientId, ...tlsPinOf(a['tlsPin'], url, 'config.audit') };
  }
  const watchdog =
    r['watchdog'] === undefined || r['watchdog'] === null
      ? null
      : {
          quietMs: int(
            exactObject(r['watchdog'], 'config.watchdog', ['quietMs'])['quietMs'],
            'config.watchdog.quietMs',
            2000,
            60 * MINUTE,
          ),
        };
  for (const target of targets.values()) {
    if (target.requireCode && status === null) {
      throw new RequestError(
        'invalid',
        `config.targets '${target.id}'.requireCode: needs config.status.users (the codes are theirs)`,
      );
    }
  }
  const journalPath = str(r['journalPath'], 'config.journalPath', PATH, 1024);
  return {
    runnerId: str(r['runnerId'], 'config.runnerId', TARGET_ID),
    journalPath,
    shipLogDir: str(r['shipLogDir'], 'config.shipLogDir', PATH, 1024),
    jobsDir:
      r['jobsDir'] === undefined ? join(dirname(journalPath), 'jobs') : str(r['jobsDir'], 'config.jobsDir', PATH, 1024),
    listen: {
      host: str(listen['host'], 'config.listen.host', /^(?:[0-9a-fA-F.:]+|localhost)$/, 64),
      port: int(listen['port'], 'config.listen.port', 0, 65_535),
    },
    clients,
    watchdog,
    audit,
    status,
    alerts: r['alerts'] === undefined ? [] : parseAlerts(r['alerts'], 'config.alerts'),
    targets,
  };
}

/** A secret file: refused when anyone but its owner can read it. */
export function readSecretFile(file: string): string {
  const mode = statSync(file).mode & 0o077;
  if (mode !== 0) throw new Error(`${file}: readable by group or others (chmod 600)`);
  const secret = readFileSync(file, 'utf8').trim();
  if (secret.length < 16) throw new Error(`${file}: too short`);
  return secret;
}

export function loadConfig(file: string): RunnerConfig {
  return parseConfig(JSON.parse(readFileSync(file, 'utf8')) as unknown);
}
