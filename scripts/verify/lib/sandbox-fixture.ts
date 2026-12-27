/**
 * The sandbox verify's fixture (scripts/verify/sandbox.ts): a scratch project root with projects, markers and an
 * escape target; the engine and its capabilities; image refs pinned by digest from the local image store (no pull);
 * and cleanup that removes ONLY what this run made (its runner label, its verify label, its scratch folder).
 */
import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { detectCapabilities, type RunnerCapabilities } from '../../../runner/src/capabilities.ts';
import { parseConfig, type RunnerConfig } from '../../../runner/src/config.ts';
import { socketEngine, type EngineClient } from '../../../runner/src/engine.ts';
import { resolveRoot } from '../../../runner/src/paths.ts';
import { Runner, type RunnerEvent } from '../../../runner/src/runner.ts';
import type { ProjectRef } from '../../../runner/src/vocabulary.ts';

export const VERIFY_LABEL = 'cc.verify';

export interface Fixture {
  readonly runId: string;
  readonly base: string;
  readonly root: string;
  readonly realRoot: string;
  readonly outside: string;
  readonly ownerId: string;
  readonly engine: EngineClient;
  readonly capabilities: RunnerCapabilities;
  readonly images: { readonly base: string; readonly python: string };
  readonly uid: number;
}

/** The digest-pinned reference of a local image (refuses to pull: the verify uses what atlas already has). */
export function localDigest(image: string): string {
  const digests = JSON.parse(
    execFileSync('docker', ['image', 'inspect', image, '--format', '{{json .RepoDigests}}'], { encoding: 'utf8' }),
  ) as string[];
  const digest = digests[0];
  if (digest === undefined) throw new Error(`${image} has no repo digest locally`);
  return digest;
}

export async function createFixture(socketPath: string, scratch: string): Promise<Fixture> {
  const runId = randomBytes(4).toString('hex');
  const base = path.join(scratch, `cc4-verify-${runId}`);
  const root = path.join(base, 'root');
  const outside = path.join(base, 'outside');
  await mkdir(root, { recursive: true });
  await mkdir(outside);
  await writeFile(path.join(outside, 'host-secret.txt'), `secret-${runId}\n`);
  const engine = socketEngine(socketPath);
  const capabilities = detectCapabilities(await engine.info(), await engine.version());
  return {
    runId,
    base,
    root,
    realRoot: await resolveRoot(root),
    outside,
    ownerId: randomUUID(),
    engine,
    capabilities,
    images: { base: localDigest('alpine:3'), python: localDigest('python:3.12-alpine') },
    uid: process.getuid?.() ?? 1000,
  };
}

/** A new project folder (with a marker file naming it) under the fixture's root. */
export async function newProject(
  fixture: Fixture,
): Promise<ProjectRef & { readonly dir: string; readonly marker: string }> {
  const projectId = randomUUID();
  const dir = path.join(fixture.root, 'org', fixture.ownerId, projectId);
  await mkdir(dir, { recursive: true });
  const marker = `cc4-marker-${projectId}`;
  await writeFile(path.join(dir, marker), 'mine\n');
  return { scope: 'org', ownerId: fixture.ownerId, projectId, dir, marker };
}

/** The idle limit the real pass runs with (short, so the stop is measured in seconds). */
export const IDLE_LIMIT_SECONDS = 4;

export interface ConfigOverrides {
  readonly idleStopSeconds?: number;
  readonly fullPercent?: number;
}

export function runnerConfig(fixture: Fixture, socketPath: string, overrides: ConfigOverrides = {}): RunnerConfig {
  return parseConfig({
    runnerId: `verify-${fixture.runId}`,
    hubUrl: 'ws://127.0.0.1:9/unused',
    socketPath,
    projectRoot: fixture.root,
    sandboxUid: fixture.uid,
    sandboxGid: fixture.uid,
    images: { base: fixture.images.base, python: fixture.images.python },
    profiles: {
      small: { image: 'base', memoryMiB: 256, cpus: 1, pids: 128, tmpMiB: 16 },
      // Measured 2026-11-12 on atlas: this cap, two cores and four readers hold `full` at ~16% (the A0.1 livelock).
      thrash: { image: 'python', memoryMiB: 128, cpus: 2, pids: 64, tmpMiB: 16 },
    },
    idleStopSeconds: overrides.idleStopSeconds ?? IDLE_LIMIT_SECONDS,
    tickSeconds: 1,
    execTimeoutSeconds: 180,
    watchdog: { fullPercent: overrides.fullPercent ?? 10, sustainSeconds: 20, sampleSeconds: 2 },
  });
}

export type RunnerClass = new (config: RunnerConfig, deps: ConstructorParameters<typeof Runner>[1]) => Runner;

export function makeRunner(
  fixture: Fixture,
  config: RunnerConfig,
  events: RunnerEvent[],
  RunnerType: RunnerClass = Runner,
): Runner {
  return new RunnerType(config, {
    engine: fixture.engine,
    capabilities: fixture.capabilities,
    realRoot: fixture.realRoot,
    emit: (event) => events.push(event),
  });
}

/** A container this run made OUTSIDE the runner (a stranger's), labelled only with the verify label. */
export function startForeign(fixture: Fixture, name: string, labels: Readonly<Record<string, string>> = {}): string {
  const args = ['run', '-d', '--name', `${name}-${fixture.runId}`, '--label', `${VERIFY_LABEL}=${fixture.runId}`];
  for (const [key, value] of Object.entries(labels)) args.push('--label', `${key}=${value}`);
  args.push(
    '--cpus',
    '0.5',
    '--memory',
    '32m',
    '--memory-swap',
    '32m',
    '--network',
    'none',
    '--cap-drop',
    'ALL',
    fixture.images.base,
    'sleep',
    '600',
  );
  return execFileSync('docker', args, { encoding: 'utf8' }).trim();
}

/** Removes every container this run made (its runner's label, its verify label). Never touches anything else. */
export function removeContainers(fixture: Fixture): number {
  let removed = 0;
  for (const filter of [`label=cc.runner=verify-${fixture.runId}`, `label=${VERIFY_LABEL}=${fixture.runId}`]) {
    const ids = execFileSync('docker', ['ps', '-aq', '--filter', filter], { encoding: 'utf8' })
      .split('\n')
      .filter(Boolean);
    if (ids.length > 0) execFileSync('docker', ['rm', '-f', ...ids], { stdio: 'ignore' });
    removed += ids.length;
  }
  return removed;
}

/** Removes this run's containers and its scratch folder. */
export async function cleanup(fixture: Fixture): Promise<void> {
  removeContainers(fixture);
  await rm(fixture.base, { recursive: true, force: true });
}

export const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
