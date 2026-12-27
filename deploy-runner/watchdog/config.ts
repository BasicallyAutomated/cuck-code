/**
 * The watchdog's configuration (`CC_WATCHDOG_CONFIG`): which runner it watches, how quiet is too quiet, and per target
 * the health checks it looks at and the rollback command it runs ITSELF when the runner cannot (typically an `ssh`
 * to the deploy machine that retags `:rollback` and brings the compose project up).
 *
 *   {
 *     "watchdogId": "watchdog-1", "journalPath": "/var/lib/cc-watchdog/journal.db",
 *     "runner": { "url": "http://deploys.lan:7421", "clientId": "watchdog", "secretFile": "/etc/cc-watchdog/runner.secret" },
 *     "pollMs": 5000, "quietMs": 60000,
 *     "alerts": [{ "kind": "smtp", … }],
 *     "targets": [{ "id": "app", "name": "App", "deadlineMs": 900000,
 *                   "health": [ { "kind": "page", … }, { "kind": "read", … } ],
 *                   "rollback": { "name": "rollback", "argv": ["ssh", "deploys", "cc-rollback", "{targetId}", "{jobId}"] } }]
 *   }
 *
 * The rollback's argv may name `{targetId}` and `{jobId}` (the job it rolls back), so the far side can look the job
 * up and apply the runner's own rule (deploy-runner/job-facts.ts). Health checks may pin a certificate (`tlsPin`).
 */
import { readFileSync } from 'node:fs';
import { exactObject, int, RequestError, str } from '../../runner/src/strict.ts';
import { parseAlerts, type AlertChannelConfig } from '../src/alerts/config.ts';
import { CLIENT_ID } from '../src/channel.ts';
import { healthCheck, TARGET_ID } from '../src/config.ts';
import type { CommandSpec, HealthCheck } from '../src/types.ts';

const PATH = /^\/[^\0]*$/;
const URL_PATTERN = /^https?:\/\/[^\s]+$/;
const ANY = /^[\s\S]+$/;
const MINUTE = 60_000;

export interface WatchedTarget {
  readonly id: string;
  readonly name: string;
  /** A job still not settled this long after it was created is rolled back. */
  readonly deadlineMs: number;
  /** What the watchdog looks at itself (no version check: it does not know which version should answer). */
  readonly health: readonly HealthCheck[];
  readonly rollback: CommandSpec;
}

export interface WatchdogConfig {
  readonly watchdogId: string;
  readonly journalPath: string;
  readonly runner: { readonly url: string; readonly clientId: string; readonly secretFile: string };
  readonly pollMs: number;
  readonly quietMs: number;
  readonly alerts: readonly AlertChannelConfig[];
  readonly targets: ReadonlyMap<string, WatchedTarget>;
}

/** A check the watchdog looks at itself: a page or a read (it does not know which version should answer). */
const check = (value: unknown, where: string): HealthCheck => healthCheck(value, where, ['page', 'read']);

export function parseWatchdogConfig(value: unknown): WatchdogConfig {
  const r = exactObject(
    value,
    'config',
    ['watchdogId', 'journalPath', 'runner', 'targets'],
    ['pollMs', 'quietMs', 'alerts'],
  );
  const runner = exactObject(r['runner'], 'config.runner', ['url', 'clientId', 'secretFile']);
  const rawTargets = r['targets'];
  if (!Array.isArray(rawTargets) || rawTargets.length === 0)
    throw new RequestError('invalid', 'config.targets: at least one');
  const targets = new Map<string, WatchedTarget>();
  rawTargets.forEach((raw, i) => {
    const at = `config.targets[${String(i)}]`;
    const t = exactObject(raw, at, ['id', 'name', 'health', 'rollback'], ['deadlineMs']);
    const health = t['health'];
    if (!Array.isArray(health) || health.length === 0)
      throw new RequestError('invalid', `${at}.health: at least one check`);
    const rb = exactObject(t['rollback'], `${at}.rollback`, ['name', 'argv'], ['timeoutMs', 'cwd']);
    const argv = rb['argv'];
    if (!Array.isArray(argv) || argv.length === 0)
      throw new RequestError('invalid', `${at}.rollback.argv: at least one`);
    const id = str(t['id'], `${at}.id`, TARGET_ID);
    targets.set(id, {
      id,
      name: str(t['name'], `${at}.name`, ANY, 120),
      deadlineMs:
        t['deadlineMs'] === undefined ? 15 * MINUTE : int(t['deadlineMs'], `${at}.deadlineMs`, 1000, 6 * 60 * MINUTE),
      health: health.map((c, j) => check(c, `${at}.health[${String(j)}]`)),
      rollback: {
        name: str(rb['name'], `${at}.rollback.name`, /^[a-z][a-z0-9._:-]{0,47}$/),
        argv: argv.map((a, j) => str(a, `${at}.rollback.argv[${String(j)}]`, ANY, 4096)),
        timeoutMs:
          rb['timeoutMs'] === undefined
            ? 10 * MINUTE
            : int(rb['timeoutMs'], `${at}.rollback.timeoutMs`, 100, 60 * MINUTE),
        ...(rb['cwd'] === undefined ? {} : { cwd: str(rb['cwd'], `${at}.rollback.cwd`, PATH, 1024) }),
      },
    });
  });
  return {
    watchdogId: str(r['watchdogId'], 'config.watchdogId', TARGET_ID),
    journalPath: str(r['journalPath'], 'config.journalPath', PATH, 1024),
    runner: {
      url: str(runner['url'], 'config.runner.url', URL_PATTERN, 1024),
      clientId: str(runner['clientId'], 'config.runner.clientId', CLIENT_ID),
      secretFile: str(runner['secretFile'], 'config.runner.secretFile', PATH, 1024),
    },
    pollMs: r['pollMs'] === undefined ? 5000 : int(r['pollMs'], 'config.pollMs', 200, MINUTE),
    quietMs: r['quietMs'] === undefined ? MINUTE : int(r['quietMs'], 'config.quietMs', 1000, 60 * MINUTE),
    alerts: r['alerts'] === undefined ? [] : parseAlerts(r['alerts'], 'config.alerts'),
    targets,
  };
}

export const loadWatchdogConfig = (file: string): WatchdogConfig =>
  parseWatchdogConfig(JSON.parse(readFileSync(file, 'utf8')) as unknown);
