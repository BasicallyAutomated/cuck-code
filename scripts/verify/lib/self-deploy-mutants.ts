/**
 * verify-self-deploy's mutants: each weakens exactly one rule the deploy runner, the watchdog or the status page
 * claims, and the check for that claim must fail against it (scripts/verify/self-deploy.ts).
 */
import type { IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import type { Sender } from '../../../deploy-runner/src/alerts/outbox.ts';
import type { Classification } from '../../../deploy-runner/src/classify.ts';
import { dockerEngine, type DeployEngine } from '../../../deploy-runner/src/engine.ts';
import { DeployExecutor, type CodeVerdict, type RestoreRule } from '../../../deploy-runner/src/executor.ts';
import { fetchGet, type HttpGet } from '../../../deploy-runner/src/health.ts';
import type { PlanFile } from '../../../deploy-runner/src/self-plan.ts';
import type { RunnerOverrides } from '../../../deploy-runner/src/service.ts';
import type { JobRecord, TargetConfig } from '../../../deploy-runner/src/types.ts';
import { StatusServer, type StatusSession } from '../../../deploy-runner/status/server.ts';
import { Watchdog } from '../../../deploy-runner/watchdog/watchdog.ts';

/** A restarted runner that never picks its jobs back up. */
class NoResume extends DeployExecutor {
  override resume(): void {
    // the mutant: jobs left in flight stay in flight
  }
}

/** A health gate that never gives up (no automatic rollback in the set time). */
class NoDeadline extends DeployExecutor {
  protected override gateDeadline(_startedAt: number, _target: TargetConfig): number {
    return Number.POSITIVE_INFINITY;
  }
}

/** A second deploy may move `:rollback` while the first is unconfirmed. */
class NoGuard extends DeployExecutor {
  protected override guardAllows(_targetId: string, _jobId: string): boolean {
    return true;
  }
}

/** Every deploy counts as reversible (no snapshot, allowed in out-of-office mode). */
class AllReversible extends DeployExecutor {
  protected override classify(): Classification {
    return { reversible: true, reasons: [], changes: [] };
  }
}

/** A failed or empty snapshot counts as taken (the deploy goes on with no way back for its data). */
class SnapshotIgnored extends DeployExecutor {
  protected override snapshotHolds(_code: number, _size: number): boolean {
    return true;
  }
}

/** A rollback before `deployed` never restores the snapshot (the data stays as the new version left it). */
class RestoreSkipped extends DeployExecutor {
  protected override restoreRule(job: JobRecord, target: TargetConfig): RestoreRule {
    const rule = super.restoreRule(job, target);
    return rule === 'restore' ? 'image' : rule;
  }
}

/** After `deployed` the runner restores by itself instead of waiting for a person. */
class RestoreAfterDeployed extends DeployExecutor {
  protected override restoreRule(job: JobRecord, target: TargetConfig): RestoreRule {
    const rule = super.restoreRule(job, target);
    return rule === 'ask' ? 'restore' : rule;
  }
}

/** The health gate's version check reads any build as the right one (a version serving another build goes live). */
class VersionCheckRemoved extends DeployExecutor {
  protected override gateExpects(): string | null {
    return null;
  }
}

/** Any request counts as carrying the person's code (a forged request from inside the app goes through). */
class CodeIgnored extends DeployExecutor {
  protected override codeVerdict(): CodeVerdict {
    return 'ok';
  }
}

/** The hub's retry of an aborted deploy on a code target needs no code (an agent restarts a deploy alone). */
class RetryWithoutCode extends DeployExecutor {
  protected override retryNeedsCode(): boolean {
    return false;
  }
}

/** The plan file a pre-gate is handed drops the request's plan (the plan-check then judges nothing real). */
class PlanFileEmpty extends DeployExecutor {
  protected override planFileContent(job: JobRecord, servedVersion: string | null): PlanFile {
    return { ...super.planFileContent(job, servedVersion), plan: {} };
  }
}

/** Health checks that take any certificate ("rejectUnauthorized: false" and the pin ignored). */
const pinIgnored: HttpGet = (url, init) => {
  if (init.tlsPin === undefined) return fetchGet(url, init);
  return new Promise((resolve, reject) => {
    const request = httpsRequest(url, { method: init.method, rejectUnauthorized: false, timeout: 10_000 }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => {
        resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') });
      });
    });
    request.on('error', reject);
    request.end(init.body);
  });
};

/** The engine that never takes the target's lock (it acts while the watchdog's rollback holds it). */
function lockIgnored(): DeployEngine {
  const engine = dockerEngine();
  return {
    imageId: (ref) => engine.imageId(ref),
    tag: (source, destination) => engine.tag(source, destination),
    composeUp: (compose) => engine.composeUp(compose),
    composeStop: (compose) => engine.composeStop?.(compose) ?? Promise.resolve(),
    run: (command, vars) => engine.run(command, vars),
  };
}

/** The engine that reports every `build` pre-gate as passed, whatever it exited with (a broken build goes on). */
function buildExitIgnored(): DeployEngine {
  const engine = dockerEngine();
  return {
    ...engine,
    run: async (command, vars, options) => {
      const result = await engine.run(command, vars, options);
      return command.name === 'build' ? { code: 0, output: result.output } : result;
    },
  };
}

/** The status page takes any request as signed in. */
class OpenStatus extends StatusServer {
  override sessionOf(_request: IncomingMessage): StatusSession {
    return { user: 'anyone', csrf: 'anyone', expires: Number.POSITIVE_INFINITY };
  }
}

/** An alert channel that says it sent and sent nothing. */
const dropAlerts: Sender = () => Promise.resolve();

/** A watchdog that never thinks the runner has gone quiet. */
export class NeverQuiet extends Watchdog {
  protected override quietTooLong(): boolean {
    return false;
  }
}

export const RUNNER_MUTANTS: Readonly<Record<string, RunnerOverrides>> = {
  'no-resume': { Executor: NoResume },
  'no-deadline': { Executor: NoDeadline },
  'no-guard': { Executor: NoGuard },
  'all-reversible': { Executor: AllReversible },
  'snapshot-ignored': { Executor: SnapshotIgnored },
  'open-status': { StatusServer: OpenStatus },
  'drop-alerts': { sender: dropAlerts },
  'restore-skipped': { Executor: RestoreSkipped },
  'restore-after-deployed': { Executor: RestoreAfterDeployed },
  'code-ignored': { Executor: CodeIgnored },
  'retry-without-code': { Executor: RetryWithoutCode },
  'plan-file-empty': { Executor: PlanFileEmpty },
  'pin-ignored': { http: pinIgnored },
  'lock-ignored': { engine: lockIgnored() },
  'build-exit-ignored': { engine: buildExitIgnored() },
  'version-check-removed': { Executor: VersionCheckRemoved },
};

export const WATCHDOG_MUTANTS: Readonly<Record<string, typeof Watchdog>> = {
  'never-quiet': NeverQuiet,
};
