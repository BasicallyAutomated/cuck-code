/**
 * A project's REMEMBERED SETUP (A2.8, DESIGN § One agent runtime › tool tiers): the packages its sessions installed,
 * replayed into its warm image (./build.ts) so the next sandbox starts with them. A step names a package manager and
 * packages, never a command: the runner composes every command itself, as argv, so a package name can never become
 * shell text. The setup is kept ON the project's warm image (a label, ./warm.ts), so "what this project installed"
 * and "the image it starts from" can never disagree.
 *
 *   live       what the install runs in the RUNNING sandbox (its own user, a read-only root, HOME=/tmp), through the
 *              proxy: npm into /work/node_modules, pip into the user site under /tmp. apt and cargo cannot land there
 *              (they need the root file system): they go to the image only, and the answer says so.
 *   build      what the warm build runs as root on the image's own file system, also through the proxy.
 */
import { RequestError } from '../strict.ts';

export const SETUP_MANAGERS = ['npm', 'pip', 'apt', 'cargo'] as const;
export type SetupManager = (typeof SETUP_MANAGERS)[number];

export interface SetupStep {
  readonly manager: SetupManager;
  readonly packages: readonly string[];
}

export const MAX_SETUP_STEPS = 64;
export const MAX_STEP_PACKAGES = 20;
/** A package name with an optional version (`left-pad@1.3.0`, `numpy==2.1.0`, `@scope/x`); never an option. */
const PACKAGE = /^[A-Za-z0-9@][A-Za-z0-9@._/+:=~^<>-]{0,127}$/;

export function parseSetupStep(value: unknown, where = 'step'): SetupStep {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new RequestError('invalid', `${where}: expected { manager, packages }`);
  }
  const record = value as Readonly<Record<string, unknown>>;
  const extra = Object.keys(record).filter((key) => key !== 'manager' && key !== 'packages');
  if (extra.length > 0) throw new RequestError('invalid', `${where}: unknown field ${extra[0] ?? ''}`);
  const manager = record['manager'];
  if (typeof manager !== 'string' || !(SETUP_MANAGERS as readonly string[]).includes(manager)) {
    throw new RequestError('invalid', `${where}.manager: one of ${SETUP_MANAGERS.join(', ')}`);
  }
  const packages = record['packages'];
  if (!Array.isArray(packages) || packages.length === 0 || packages.length > MAX_STEP_PACKAGES) {
    throw new RequestError('invalid', `${where}.packages: 1 to ${String(MAX_STEP_PACKAGES)} names`);
  }
  for (const name of packages) {
    if (typeof name !== 'string' || !PACKAGE.test(name)) {
      throw new RequestError('invalid', `${where}.packages: not a package name`);
    }
  }
  return { manager: manager as SetupManager, packages: [...(packages as string[])] };
}

/** The setup kept on an image label: refused entries are dropped (a hand-edited label never runs). */
export function parseSetup(text: string | undefined): SetupStep[] {
  if (text === undefined || text === '') return [];
  try {
    const value: unknown = JSON.parse(text);
    if (!Array.isArray(value)) return [];
    return value.slice(0, MAX_SETUP_STEPS).flatMap((item, index) => {
      try {
        return [parseSetupStep(item, `setup[${String(index)}]`)];
      } catch {
        return [];
      }
    });
  } catch {
    return [];
  }
}

/** The setup with one more step; a step already remembered (same manager and packages) is not added twice. */
export function remember(setup: readonly SetupStep[], step: SetupStep): SetupStep[] {
  const same = (a: SetupStep) => a.manager === step.manager && a.packages.join('\0') === step.packages.join('\0');
  if (setup.some(same)) return [...setup];
  return [...setup, step].slice(-MAX_SETUP_STEPS);
}

/** Where a live install of `manager` lands: in the running sandbox, or only in the image (the next sandbox). */
export function liveTarget(manager: SetupManager): 'sandbox' | 'image' {
  return manager === 'npm' || manager === 'pip' ? 'sandbox' : 'image';
}

/** The argv a live install runs in the sandbox (cwd /work). */
export function liveArgv(step: SetupStep): readonly string[] {
  switch (step.manager) {
    case 'npm':
      return [
        'npm',
        'install',
        '--no-audit',
        '--no-fund',
        '--no-update-notifier',
        '--cache',
        '/tmp/.npm-cache',
        ...step.packages,
      ];
    case 'pip':
      return ['pip', 'install', '--no-cache-dir', '--disable-pip-version-check', '--user', ...step.packages];
    case 'apt':
    case 'cargo':
      throw new RequestError('refused', `${step.manager} installs need the image's own file system`);
  }
}

/** The argv the warm build runs for a step (as root, in the build container). */
export function buildArgv(step: SetupStep): readonly string[] {
  switch (step.manager) {
    case 'npm':
      return ['npm', 'install', '-g', '--no-audit', '--no-fund', '--no-update-notifier', ...step.packages];
    case 'pip':
      return ['pip', 'install', '--no-cache-dir', '--disable-pip-version-check', ...step.packages];
    case 'apt':
      return [
        '/bin/sh',
        '-c',
        'apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends "$@" && rm -rf /var/lib/apt/lists/*',
        'cc-apt',
        ...step.packages,
      ];
    case 'cargo':
      return ['cargo', 'install', '--root', '/usr/local', ...step.packages];
  }
}
