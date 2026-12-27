/**
 * Long-lived children get a capped group of their own (A2b.17; DESIGN.md § … keeps running when AutoHUB
 * doesn't › 1, § Resource reservations › Enforcement). A background process an agent starts (`proc.spawn`: a VM, a
 * dev server, a database) outlives the call that started it, and it would otherwise live in the group of whatever
 * runs the tool host: in local mode that is the ENGINE, so a 16 GB VM would count against the engine's cap and the
 * kernel would kill the engine (and every agent in it) for the VM's memory.
 *
 * So every background process starts in its own transient scope, `cuck-job-svc-<id>.scope`, with MemoryMax,
 * MemorySwapMax=0 and a high oom_score_adj (./scope.ts `wrapJob`). `systemd-run --scope` moves the process out of
 * the caller's group before it runs, so not one page of it is ever charged to the engine. The scope's cap is the
 * host's lease limits when it has them (a worker), else `CUCK_LONG_LIVED_MEMORY` (`16G`), else half the machine's
 * memory (the reservation's default, § Resource reservations).
 *
 * Where no scope can be made (no cgroup v2, no systemd user manager, a container, macOS, Windows' Node host), the
 * process runs where it would have, under `prlimit` when there is one: the weaker answer, said plainly by
 * `placement()` and by the host's enforcement report (memory `weak` or `none`), never silently. Its output is left
 * as the program wrote it.
 */
import { spawn } from 'node:child_process';
import os from 'node:os';
import type { HostProcesses, ProcessExit, ProcessSpec } from '../../host/types.ts';
import { enforcementFrom, probeFacts, type EnforcementFacts } from './probe.ts';
import { freezeArgv, wrapJob, type JobLimits } from './scope.ts';
import type { Enforcer } from './index.ts';

/** Where a long-lived child runs: a scope of its own, or (weaker) the caller's group. */
export type LongLivedPlacement = 'own_scope' | 'caller_group';

export interface LongLivedOptions {
  /** The scope's cap; omitted: `CUCK_LONG_LIVED_MEMORY`, else half the machine. */
  readonly limits?: JobLimits | null;
  readonly facts?: EnforcementFacts;
  readonly env?: NodeJS.ProcessEnv;
  /** Total memory (tests). */
  readonly totalBytes?: number;
  /** Whether a scope can really be made (tests); omitted: tried once per process (`scopeWorks`). */
  readonly scopeWorks?: boolean;
}

const SIZE = /^\s*([0-9]+(?:\.[0-9]+)?)\s*([kmgt]?)i?b?\s*$/i;
const SCALE: Readonly<Record<string, number>> = { '': 1, k: 1024, m: 1024 ** 2, g: 1024 ** 3, t: 1024 ** 4 };

/** The cap a long-lived child gets when the host has no lease limits. */
export function defaultLongLivedLimits(
  env: NodeJS.ProcessEnv = process.env,
  totalBytes: number = os.totalmem(),
): JobLimits {
  const match = SIZE.exec(env['CUCK_LONG_LIVED_MEMORY'] ?? '');
  const scale = SCALE[(match?.[2] ?? '').toLowerCase()] ?? 1;
  const asked = match === null ? 0 : Math.floor(Number(match[1]) * scale);
  return { memoryBytes: asked > 0 ? asked : Math.floor(totalBytes / 2), cores: os.availableParallelism() };
}

/** Whether this user may really make a scope (systemd-run exists AND its manager answers), tried once with `true`. */
export function scopeWorks(facts: EnforcementFacts, env: NodeJS.ProcessEnv = process.env): Promise<boolean> {
  if (!facts.systemdRun || !facts.cgroupV2) return Promise.resolve(false);
  return new Promise((resolve) => {
    const args = [...(facts.root ? [] : ['--user']), '--scope', '--quiet', '--collect', '--', 'true'];
    const child = spawn('systemd-run', args, { stdio: 'ignore', env });
    child.once('error', () => {
      resolve(false);
    });
    child.once('close', (code) => {
      resolve(code === 0);
    });
  });
}

export interface LongLivedEnforcer extends Enforcer {
  readonly placement: LongLivedPlacement;
}

/** The enforcer long-lived children run under: always with limits, its units named `svc-`. */
let machine: Promise<EnforcementFacts> | null = null;

/** This machine's facts with `systemdRun` true only when a scope really works; probed once per process. */
export function machineScopeFacts(): Promise<EnforcementFacts> {
  machine ??= probeFacts().then(async (facts) => ((await scopeWorks(facts)) ? facts : { ...facts, systemdRun: false }));
  return machine;
}

export async function createLongLivedEnforcer(options: LongLivedOptions = {}): Promise<LongLivedEnforcer> {
  let facts: EnforcementFacts;
  if (options.facts === undefined) facts = await machineScopeFacts();
  else {
    const works = options.scopeWorks ?? (await scopeWorks(options.facts, options.env));
    facts = works ? options.facts : { ...options.facts, systemdRun: false };
  }
  const report = enforcementFrom(facts);
  const limits = options.limits ?? defaultLongLivedLimits(options.env, options.totalBytes);
  const placement: LongLivedPlacement = report.memory === 'hard' ? 'own_scope' : 'caller_group';
  return {
    facts,
    report,
    limits,
    gate: null,
    placement,
    wrap: (jobId, argv) => wrapJob(`svc-${jobId}`, argv, limits, facts, report),
    freeze: (unit, freeze) =>
      unit === null
        ? Promise.resolve(false)
        : new Promise((resolve) => {
            const [command, ...args] = freezeArgv(unit, freeze, facts);
            const child = spawn(command ?? 'systemctl', args, { stdio: 'ignore' });
            child.once('error', () => {
              resolve(false);
            });
            child.once('close', (code) => {
              resolve(code === 0);
            });
          }),
  };
}

/**
 * A process runner for long-lived children: each `run` goes through `inner(enforcer)`, the backend's own runner made
 * with the long-lived enforcer (so the tree kill stays the backend's), once the enforcer is known.
 */
export class LongLivedProcesses implements HostProcesses {
  readonly #options: LongLivedOptions;
  #enforcer: Promise<LongLivedEnforcer> | null = null;
  readonly #inner: (enforcer: LongLivedEnforcer) => HostProcesses;
  readonly #quote: (argument: string) => string;
  #runner: HostProcesses | null = null;

  constructor(
    inner: (enforcer: LongLivedEnforcer) => HostProcesses,
    quote: (argument: string) => string,
    options: LongLivedOptions = {},
  ) {
    this.#inner = inner;
    this.#quote = quote;
    this.#options = options;
  }

  /** The enforcer, probed at the first use (never at host creation: a host is made per request on a server). */
  enforcer(): Promise<LongLivedEnforcer> {
    this.#enforcer ??= createLongLivedEnforcer(this.#options);
    return this.#enforcer;
  }

  /** Where children run on this machine. */
  async placement(): Promise<LongLivedPlacement> {
    return (await this.enforcer()).placement;
  }

  quote(argument: string): string {
    return this.#quote(argument);
  }

  async run(spec: ProcessSpec): Promise<ProcessExit> {
    const enforcer = await this.enforcer();
    this.#runner ??= this.#inner(enforcer);
    return this.#runner.run(spec);
  }
}
