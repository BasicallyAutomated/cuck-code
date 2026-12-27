/**
 * AR.1's end-to-end mutant: a disallowed licence planted in a REAL package of the installed tree fails the licence
 * gate, through the real CLI and through the script `check:static` runs, and the same tree without the plant passes.
 *
 * The tree is a copy of what the gate reads (scripts, config, the notices, the manifests, the lockfile) around a
 * `node_modules/.pnpm` whose entries all point at the real install, except one: a real shipped package whose
 * `package.json` is copied with its `license` changed. Nothing in the real install (a hard-linked store shared by
 * every worktree) is written.
 */
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { declaredLicence, npmInventory } from './licenses.ts';
import { REPO_ROOT } from './lib/paths.ts';
import { makeTempDir } from './lib/testing.ts';

const tmp = makeTempDir('licenses-gate');
/** AGPL-class: refused outright for shipped code (config/licenses.ts DENY). */
const DISALLOWED = 'AGPL-3.0-only';

interface Planted {
  readonly name: string;
  readonly version: string;
  /** `<entry>/node_modules/<name>` under node_modules/.pnpm. */
  readonly relative: string;
}

/** A shipped package under a plain permissive licence, as the real install holds it. */
function pickShipped(): Planted {
  const store = path.join(REPO_ROOT, 'node_modules', '.pnpm');
  for (const pkg of npmInventory().packages) {
    if (pkg.scope !== 'shipped' || declaredLicence(pkg.manifest) !== 'MIT') continue;
    const relative = path.relative(store, pkg.dir);
    if (relative.startsWith('..') || !relative.split(path.sep)[0]) continue;
    return { name: pkg.name, version: pkg.version, relative };
  }
  throw new Error('no shipped MIT package is installed');
}

const COPIED = ['scripts', 'config', 'licenses'] as const;
const FILES = ['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', '.npmrc', 'src-tauri/Cargo.lock'] as const;

/** A tree the gate can run in: copied sources, the real install by link, and `planted`'s manifest rewritten. */
function build(root: string, planted: Planted, licence: string | null): void {
  for (const dir of COPIED) cpSync(path.join(REPO_ROOT, dir), path.join(root, dir), { recursive: true });
  for (const file of FILES) {
    const from = path.join(REPO_ROOT, file);
    if (!existsSync(from)) continue;
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    cpSync(from, path.join(root, file));
  }
  mkdirSync(path.join(root, 'server'), { recursive: true });
  cpSync(path.join(REPO_ROOT, 'server', 'package.json'), path.join(root, 'server', 'package.json'));
  cpSync(
    path.join(REPO_ROOT, 'server', 'THIRD-PARTY-NOTICES.txt'),
    path.join(root, 'server', 'THIRD-PARTY-NOTICES.txt'),
  );
  symlinkSync(path.join(REPO_ROOT, 'server', 'node_modules'), path.join(root, 'server', 'node_modules'));

  const modules = path.join(root, 'node_modules');
  const realModules = path.join(REPO_ROOT, 'node_modules');
  mkdirSync(path.join(modules, '.pnpm'), { recursive: true });
  for (const entry of readdirSync(realModules)) {
    if (entry !== '.pnpm') symlinkSync(path.join(realModules, entry), path.join(modules, entry));
  }
  const planted_entry = planted.relative.split(path.sep)[0] ?? '';
  for (const entry of readdirSync(path.join(realModules, '.pnpm'))) {
    if (entry !== planted_entry)
      symlinkSync(path.join(realModules, '.pnpm', entry), path.join(modules, '.pnpm', entry));
  }
  const dir = path.join(modules, '.pnpm', planted.relative);
  // The package as the real install holds it (licence files included, so the notices stay what the gate expects).
  cpSync(path.join(REPO_ROOT, 'node_modules', '.pnpm', planted.relative), dir, { recursive: true });
  const manifest = JSON.parse(
    readFileSync(path.join(REPO_ROOT, 'node_modules', '.pnpm', planted.relative, 'package.json'), 'utf8'),
  ) as Record<string, unknown>;
  if (licence !== null) manifest['license'] = licence;
  writeFileSync(path.join(dir, 'package.json'), JSON.stringify(manifest, null, 2));
}

function gate(root: string, args: readonly string[]): { status: number | null; out: string } {
  const run = spawnSync(args[0] ?? 'node', args.slice(1), { cwd: root, encoding: 'utf8', timeout: 240_000 });
  return { status: run.status, out: `${run.stdout}${run.stderr}` };
}

describe('the licence gate, end to end (AR.1)', () => {
  let planted: Planted;
  let clean: string;
  let mutant: string;

  beforeAll(() => {
    planted = pickShipped();
    clean = path.join(tmp.dir, 'clean');
    mutant = path.join(tmp.dir, 'mutant');
    build(clean, planted, null);
    build(mutant, planted, DISALLOWED);
  }, 240_000);
  afterAll(() => {
    tmp.cleanup();
  });

  it('wires the gate into check:static, and check:static runs exactly the script the tests below run', () => {
    const scripts = (
      JSON.parse(readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')) as { scripts: Record<string, string> }
    ).scripts;
    expect(scripts['check:licenses']).toBe('node scripts/licenses.ts --check');
    const pattern = /\/\^\((.+)\)\$\//.exec(scripts['check:static'] ?? '')?.[1];
    expect(pattern, 'check:static selects its legs by one /^(a|b|…)$/ pattern').toBeDefined();
    expect(new RegExp(`^(?:${pattern ?? ''})$`).test('check:licenses')).toBe(true);
  });

  it('passes on the tree as it is (the control: only the planted licence differs below)', () => {
    const run = gate(clean, ['node', 'scripts/licenses.ts', '--check']);
    expect(run.out).toContain('packages ok');
    expect(run.status).toBe(0);
  }, 240_000);

  it('fails when a shipped package declares a disallowed licence, naming the package, the licence and the why', () => {
    const run = gate(mutant, ['node', 'scripts/licenses.ts', '--check']);
    expect(run.status).toBe(1);
    expect(run.out).toContain(`${planted.name}@${planted.version}`);
    expect(run.out).toContain(DISALLOWED);
    expect(run.out).toMatch(/problem\(s\)/);
  }, 240_000);

  it('fails the check:static leg, run the way pnpm runs it, and passes it on the control', () => {
    const leg = ['pnpm', 'run', '--aggregate-output', '/^check:licenses$/'];
    expect(gate(clean, leg).status).toBe(0);
    const failing = gate(mutant, leg);
    expect(failing.status).not.toBe(0);
    expect(failing.out).toContain(planted.name);
  }, 480_000);
});
