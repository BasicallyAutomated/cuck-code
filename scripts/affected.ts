/**
 * affected — maps a change to what must run for it, without running anything (DESIGN.md § Test tiers: T0 and T1
 * run only this; T3 runs everything):
 *   (a) the vitest test files of each project (node, unit, server, browser) whose import graph reaches a changed file
 *       (the graph is read statically: scripts/lib/affected/graph.ts);
 *   (b) the Playwright specs: every spec when the boot path, the build or the suite's config changed, otherwise the
 *       specs whose own imports or whose area (a tab, a src/app folder, a UI component: rules.ts) reach a change;
 *   (c) the check:* steps whose inputs changed (check:capabilities only on its switches or its own files, scoped to
 *       `--only <group>` when only a group's tests are affected; check:generators only on scripts/gen, the feature
 *       list or a file holding a `@gen` anchor);
 *   (d) the cargo crates touched (a crate's folder, or the workspace files for all of them; dependents included);
 *   (e) the platform shard: Windows for the tool host, ConPTY, Job Objects and Rust (no macOS: LANE-PROTOCOL rule 17).
 *
 * The change is `git diff --name-only <base>...HEAD` plus the working tree (staged, unstaged and untracked files).
 *
 * Usage: node scripts/affected.ts [--base <ref>] [--rev <commit>] [--no-worktree] [--files a,b,…] [--json] [--out <file>]
 *                                 [--why <file>] [--shards] [--plan-dir <dir>] [--explain]
 *   --base       what HEAD is compared with (default: $AFFECTED_BASE, else `main`)
 *   --rev        measure the commit's tree, read from git, as `base..rev` (no working tree): what scripts/t2.sh does
 *   --files      take these paths as the change instead of asking git (comma-separated)
 *   --json       print the JSON result only (default: the human summary)
 *   --out        also write the JSON result to a file
 *   --why        print why a file selects what it does: its import chain from index.html and one test reaching it
 *   --shards     also map the result onto the T3 shards a merge is owed (scripts/lib/affected/shards.ts)
 *   --plan-dir   write that shard selection as plain files (shards, why, unit-files, e2e-specs, cap-groups) for t2.sh,
 *                and the explanation as explain.json
 *   --explain    every gate check a merge may be owed: selected or not, and why (with --json: the explanation's JSON;
 *                scripts/lib/affected/explain.ts, the fleet board's Merge checks panel)
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { GROUP_TESTS } from './check-capabilities.ts';
import {
  addEdges,
  buildGraph,
  closure,
  importChain,
  RUNTIME_EDGES,
  STATIC_EDGES,
  type Edge,
  type Graph,
  type ReadFile,
} from './lib/affected/graph.ts';
import { changedBetween, treeAt } from './lib/affected/git-tree.ts';
import { selectLintParts, selectShards, type ShardSelection } from './lib/affected/shards.ts';
import { explainMerge, explainText } from './lib/affected/explain.ts';
import {
  BUILD_CONFIG_ROOTS,
  BUILD_GLOBAL,
  BUILD_GLOBAL_UNREAD,
  BUILD_NOT_INPUTS,
  BUNDLE_INPUTS,
  CAPABILITY_INPUTS,
  CARGO_GLOBAL,
  CARGO_WORKSPACE,
  CHECK_RULES,
  E2E_AREA_OVERRIDES,
  E2E_DIR,
  E2E_FOLDER_AREAS,
  E2E_CONFIG_ROOTS,
  GENERATOR_INPUTS,
  REBRAND_INPUTS,
  REBRAND_SPECS,
  VITALS_INPUTS,
  VITEST_CONFIG_DATA,
  VITEST_CONFIG_ROOTS,
  VITEST_GLOBAL,
  VITEST_PROJECTS,
  WINDOWS_INPUTS,
  WINDOWS_TEXT,
  areaRoots,
  type VitestProject,
} from './lib/affected/rules.ts';
import { REPO_ROOT } from './lib/paths.ts';

export interface Selection {
  /** Every file of the set (the project's or the suite's) is due. */
  readonly all: boolean;
  readonly files: readonly string[];
  /** Why: the changed file that made `all` true, or the area/edge that selected the files. */
  readonly reasons: readonly string[];
}

export interface CheckSelection {
  readonly name: string;
  readonly command: string;
  readonly heavy: boolean;
  readonly why: string;
  /** The changed files that made it due. */
  readonly because: readonly string[];
}

export interface Platform {
  readonly needed: boolean;
  readonly because: readonly string[];
}

export interface AffectedResult {
  readonly changed: readonly string[];
  readonly vitest: Readonly<Record<VitestProject['name'], Selection>>;
  readonly e2e: Selection & { readonly areas: readonly string[] };
  readonly checks: readonly CheckSelection[];
  readonly crates: readonly string[];
  readonly platforms: { readonly windows: Platform };
  /** The ESLint parts (scripts/lint.ts) the change reaches, each with the changed files that reach it. */
  readonly lintParts: Readonly<Record<string, readonly string[]>>;
  /** Anything beyond the cheap set: a browser, an engine on SQLite, a container, a long check, Rust or another OS. */
  readonly heavy: boolean;
  /** Commands that run the selection (each fits one `rq run`). */
  readonly commands: readonly Command[];
}

export interface Command {
  readonly label: string;
  readonly command: string;
  readonly heavy: boolean;
  /** The rq class it needs. */
  readonly rqClass: 'linux' | 'windows';
}

export interface AffectedInput {
  readonly root: string;
  /** Every file of the tree (repo-relative). */
  readonly files: readonly string[];
  readonly changed: readonly string[];
  /** A file's current text (null when it does not exist). */
  readonly read?: ReadFile;
  /** A file's text at the base (for deleted files and anchors removed by the change). */
  readonly readBase?: ReadFile;
  /**
   * The input maps the check selection reads (default: scripts/lib/affected/rules.ts). Only a test passes them: the
   * mutant that drops an input from a shard's map (scripts/affected.explain.test.ts).
   */
  readonly maps?: Partial<InputMaps>;
}

/** What selects a check: the rules' input lists. */
export interface InputMaps {
  readonly checkRules: typeof CHECK_RULES;
  readonly generatorInputs: readonly string[];
  readonly bundleInputs: readonly string[];
  readonly vitalsInputs: readonly string[];
  readonly rebrandInputs: readonly string[];
}

/** A generator anchor comment at the start of a line (scripts/gen/lib/text.ts); in Markdown only the HTML-comment form. */
const CODE_ANCHOR = /^\s*(?:\/\/|\/\*|\{\/\*|<!--)\s*@gen:[\w-]+/m;
const MD_ANCHOR = /<!--\s*@gen:[\w-]+/;

const matches = (file: string, globs: readonly string[]): boolean =>
  globs.some((glob) => glob === '**' || path.posix.matchesGlob(file, glob));

const hits = (changed: readonly string[], globs: readonly string[]): string[] =>
  changed.filter((file) => matches(file, globs));

const sorted = (items: Iterable<string>): string[] => [...new Set(items)].sort();

function projectTests(project: VitestProject, files: readonly string[]): string[] {
  return files.filter((file) => matches(file, project.include) && !matches(file, project.exclude));
}

/** Every test → its project's setup files: an import vitest adds without the test naming it. */
function withSetupEdges(graph: Graph, files: readonly string[]): Graph {
  const extra = new Map<string, Edge[]>();
  for (const project of VITEST_PROJECTS) {
    for (const test of projectTests(project, files)) {
      extra.set(test, [...(extra.get(test) ?? []), ...project.setup.map((to): Edge => ({ to, kind: 'static' }))]);
    }
  }
  return addEdges(graph, extra);
}

function selectVitest(
  graph: Graph,
  files: readonly string[],
  changed: readonly string[],
  reached: ReadonlySet<string>,
): Record<VitestProject['name'], Selection> {
  const config = closure(VITEST_CONFIG_ROOTS, graph.deps, STATIC_EDGES);
  const global = sorted([
    ...hits(changed, VITEST_GLOBAL),
    ...changed
      .filter((file) => config.has(file) && !matches(file, VITEST_CONFIG_DATA))
      .map((f) => `${f} (vitest config)`),
  ]);
  const out = {} as Record<VitestProject['name'], Selection>;
  for (const project of VITEST_PROJECTS) {
    const tests = sorted(projectTests(project, files));
    if (global.length > 0) {
      out[project.name] = { all: true, files: tests, reasons: global };
      continue;
    }
    const picked = tests.filter((test) => reached.has(test));
    out[project.name] = { all: false, files: picked, reasons: picked.length > 0 ? ['import graph'] : [] };
  }
  return out;
}

/**
 * Changed files among the build's inputs: BUILD_GLOBAL, a BUILD_GLOBAL_UNREAD file nothing imports, and the static
 * closure of the given config roots; never a test file (BUILD_NOT_INPUTS).
 */
function buildChanges(graph: Graph, changed: readonly string[], roots: readonly string[]): string[] {
  const config = closure(roots, graph.deps, STATIC_EDGES);
  const inputs = changed.filter((file) => !matches(file, BUILD_NOT_INPUTS));
  const unread = inputs.filter(
    (file) => matches(file, BUILD_GLOBAL_UNREAD) && (graph.importers.get(file) ?? []).length === 0,
  );
  return sorted([
    ...hits(inputs, BUILD_GLOBAL),
    ...unread.map((file) => `${file} (read by no import: assumed a build input)`),
    ...inputs.filter((file) => config.has(file)).map((file) => `${file} (build config)`),
  ]);
}

/**
 * What an area's code can break on: its files and what they load, where a lazy `import()` counts only inside the
 * area's own folder (the shell lazily loads every tab; a tab's spec does not drive the others).
 */
function areaReach(graph: Graph, files: readonly string[], root: string): Set<string> {
  const seen = new Set<string>();
  const queue = files.filter((file) => file.startsWith(root));
  for (const next of queue) {
    if (seen.has(next)) continue;
    seen.add(next);
    for (const edge of graph.deps.get(next) ?? []) {
      if (edge.kind === 'type' || seen.has(edge.to)) continue;
      if (edge.kind === 'dynamic' && !edge.to.startsWith(root)) continue;
      if (edge.kind === 'read') seen.add(edge.to);
      else queue.push(edge.to);
    }
  }
  return seen;
}

/** The area names a spec drives (rules.ts). */
export function specAreas(spec: string, featureIds: ReadonlySet<string>, appDirs: ReadonlySet<string>): string[] {
  const rel = spec.slice(E2E_DIR.length + 1);
  const parts = rel.split('/');
  if (parts.length === 1) return ['shell'];
  const folder = parts[0] ?? '';
  const folderAreas = E2E_FOLDER_AREAS[folder];
  if (folderAreas !== undefined) return [...folderAreas];
  const base = (parts.at(-1) ?? '').replace(/\.spec\.ts$/, '').split('.')[0] ?? '';
  const override = E2E_AREA_OVERRIDES[base];
  if (override !== undefined) return [...override];
  if (featureIds.has(base)) return [`feature:${base}`];
  if (appDirs.has(base)) return [`app:${base}`];
  return ['shell'];
}

function subdirs(files: readonly string[], prefix: string): Set<string> {
  const out = new Set<string>();
  for (const file of files) {
    if (!file.startsWith(prefix)) continue;
    const rest = file.slice(prefix.length).split('/');
    if (rest.length > 1 && rest[0] !== undefined) out.add(rest[0]);
  }
  return out;
}

function selectE2e(
  graph: Graph,
  files: readonly string[],
  changed: readonly string[],
): Selection & { readonly areas: readonly string[] } {
  const specs = sorted(files.filter((file) => file.startsWith(`${E2E_DIR}/`) && file.endsWith('.spec.ts')));
  const global = buildChanges(graph, changed, [...BUILD_CONFIG_ROOTS, ...E2E_CONFIG_ROOTS]);
  if (global.length > 0) return { all: true, files: specs, reasons: global, areas: [] };
  const boot = closure(['index.html'], graph.deps, STATIC_EDGES);
  const onBoot = changed.filter((file) => boot.has(file));
  if (onBoot.length > 0) return { all: true, files: specs, reasons: onBoot.map((f) => `${f} (boot path)`), areas: [] };
  const featureIds = subdirs(files, 'src/features/');
  const appDirs = subdirs(files, 'src/app/');
  const changedSet = new Set(changed);
  const areaCache = new Map<string, boolean>();
  const areaHit = (area: string): boolean => {
    const cached = areaCache.get(area);
    if (cached !== undefined) return cached;
    const root = areaRoots(area);
    const reach = root === null ? new Set<string>() : areaReach(graph, files, root);
    const hit = [...changedSet].some((file) => reach.has(file));
    areaCache.set(area, hit);
    return hit;
  };
  const picked: string[] = [];
  const areas = new Set<string>();
  const reasons = new Set<string>();
  for (const spec of specs) {
    const own = closure([spec], graph.deps, RUNTIME_EDGES);
    if (changed.some((file) => own.has(file))) {
      picked.push(spec);
      reasons.add(`${spec}: its imports`);
      continue;
    }
    const hitAreas = specAreas(spec, featureIds, appDirs).filter(areaHit);
    if (hitAreas.length > 0) {
      picked.push(spec);
      for (const area of hitAreas) areas.add(area);
    }
  }
  for (const area of areas) reasons.add(`area ${area}`);
  return { all: false, files: picked, reasons: sorted(reasons), areas: sorted(areas) };
}

function selectCapabilities(changed: readonly string[], read: ReadFile): CheckSelection[] {
  const make = (only: string | null, because: readonly string[]): CheckSelection => ({
    name: only === null ? 'check:capabilities' : `check:capabilities --only ${only}`,
    command: only === null ? 'pnpm check:capabilities' : `pnpm check:capabilities --only ${only}`,
    heavy: true,
    why: only === null ? 'the capability switches or the check itself' : `a test of capability group ${only} changed`,
    because,
  });
  // The repo's rule (AGENTS.md, DESIGN.md § Test tiers): the full run only when the switches (or the check) change;
  // a changed test of a group gets that group's run, `--only <group>`.
  const full = hits(changed, CAPABILITY_INPUTS);
  if (full.length > 0) return [make(null, full)];
  const groups = new Map<string, string[]>();
  for (const file of changed) {
    if (!/\.test\.tsx?$/.test(file)) continue;
    const text = read(file) ?? '';
    for (const [group, owners] of Object.entries(GROUP_TESTS)) {
      const owned = owners.some((owner) => file === owner || file.startsWith(`${owner}/`));
      if (owned || text.includes(`CAPABILITIES.${group}`)) groups.set(group, [...(groups.get(group) ?? []), file]);
    }
  }
  return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([group, owned]) => make(group, owned));
}

function selectChecks(input: AffectedInput, graph: Graph, read: ReadFile, e2e: Selection): CheckSelection[] {
  const { changed } = input;
  const out: CheckSelection[] = [];
  const maps = input.maps ?? {};
  for (const rule of maps.checkRules ?? CHECK_RULES) {
    let because = hits(changed, rule.inputs);
    if (rule.name === 'check:backend') {
      const kit = closure(['scripts/check-backend/cli.ts', 'scripts/mock-server/server.ts'], graph.deps, RUNTIME_EDGES);
      because = sorted([...because, ...changed.filter((file) => kit.has(file))]);
    }
    if (because.length > 0)
      out.push({ name: rule.name, command: rule.command, heavy: rule.heavy, why: rule.why, because });
  }
  const readBase = input.readBase ?? (() => null);
  const generatorGraph = closure(['scripts/gen/check-generators.ts'], graph.deps, STATIC_EDGES);
  const anchored = (file: string, text: string | null): boolean =>
    text !== null && (file.endsWith('.md') ? MD_ANCHOR : CODE_ANCHOR).test(text);
  const generators = changed.filter(
    (file) =>
      matches(file, maps.generatorInputs ?? GENERATOR_INPUTS) ||
      generatorGraph.has(file) ||
      anchored(file, read(file)) ||
      anchored(file, readBase(file)),
  );
  if (generators.length > 0)
    out.push({
      name: 'check:generators',
      command: 'pnpm check:generators',
      heavy: true,
      why: 'scripts/gen, the feature list or a file holding a @gen anchor',
      because: generators,
    });
  out.push(...selectCapabilities(changed, read));
  const app = closure(['index.html'], graph.deps, RUNTIME_EDGES);
  const build = new Set(buildChanges(graph, changed, BUILD_CONFIG_ROOTS).map((reason) => reason.split(' ')[0]));
  const appChanged = changed.filter((file) => app.has(file) || build.has(file));
  const bundles = sorted([...appChanged, ...hits(changed, maps.bundleInputs ?? BUNDLE_INPUTS)]);
  if (bundles.length > 0)
    out.push({
      name: 'check:bundles',
      command: 'pnpm check:bundles',
      heavy: true,
      why: 'the app build or its size budgets',
      because: bundles,
    });
  const vitals = sorted([...appChanged, ...hits(changed, maps.vitalsInputs ?? VITALS_INPUTS)]);
  if (vitals.length > 0)
    out.push({
      name: 'check:vitals',
      command: 'E2E_LANE=ci pnpm check:vitals',
      heavy: true,
      why: 'the app build or the vitals lab',
      because: vitals,
    });
  const rebrandSpecs = e2e.files.filter((spec) => REBRAND_SPECS.some((s) => spec === s || spec.startsWith(s)));
  const rebrand = sorted([
    ...hits(changed, maps.rebrandInputs ?? REBRAND_INPUTS),
    ...rebrandSpecs.map((spec) => `${spec} (selected)`),
  ]);
  if (rebrand.length > 0)
    out.push({
      name: 'check:rebrand',
      command: 'E2E_LANE=ci pnpm check:rebrand',
      heavy: true,
      why: 'the brand, or a spec the rebrand run repeats',
      because: rebrand,
    });
  return out;
}

interface Crate {
  readonly name: string;
  /** Folder (repo-relative, ending in /). */
  readonly dir: string;
  /** Names of the workspace crates it depends on by path. */
  readonly deps: readonly string[];
}

/** The cargo workspace's members (src-tauri/Cargo.toml `members`), with their path dependencies. */
export function readCrates(read: ReadFile): Crate[] {
  const workspace = read(`${CARGO_WORKSPACE}/Cargo.toml`);
  if (workspace === null) return [];
  const members = /members\s*=\s*\[([^\]]*)\]/.exec(workspace)?.[1] ?? '"."';
  const dirs = [...members.matchAll(/"([^"]+)"/g)].map((m) => m[1] ?? '.');
  const raw = dirs.map((dir) => {
    const folder = dir === '.' ? `${CARGO_WORKSPACE}/` : `${CARGO_WORKSPACE}/${dir}/`;
    const toml = read(`${folder}Cargo.toml`) ?? '';
    const name = /\[package\][^[]*?\bname\s*=\s*"([^"]+)"/s.exec(toml)?.[1] ?? dir;
    const pathDeps = [...toml.matchAll(/^\s*([\w-]+)\s*=\s*\{[^}]*\bpath\s*=\s*"([^"]+)"/gm)].map((m) =>
      path.posix.normalize(path.posix.join(folder, m[2] ?? '')),
    );
    return { name, dir: folder, pathDeps };
  });
  return raw.map(({ name, dir, pathDeps }) => ({
    name,
    dir,
    deps: raw.filter((other) => pathDeps.some((p) => `${p}/` === other.dir)).map((other) => other.name),
  }));
}

function selectCrates(changed: readonly string[], read: ReadFile): string[] {
  const crates = readCrates(read);
  if (crates.length === 0) return [];
  if (hits(changed, CARGO_GLOBAL).length > 0) return sorted(crates.map((crate) => crate.name));
  const touched = new Set<string>();
  for (const file of changed) {
    // The deepest crate folder holding the file (tool-host/ inside src-tauri/ belongs to the tool host).
    const owner = crates
      .filter((crate) => file.startsWith(crate.dir))
      .sort((a, b) => b.dir.length - a.dir.length)
      .at(0);
    if (owner !== undefined && !file.startsWith(`${CARGO_WORKSPACE}/target/`)) touched.add(owner.name);
  }
  // A crate's dependents build against it: they are touched too.
  let grew = true;
  while (grew) {
    grew = false;
    for (const crate of crates) {
      if (!touched.has(crate.name) && crate.deps.some((dep) => touched.has(dep))) {
        touched.add(crate.name);
        grew = true;
      }
    }
  }
  return sorted(touched);
}

function selectPlatforms(
  changed: readonly string[],
  crates: readonly string[],
  read: ReadFile,
  readBase: ReadFile,
): AffectedResult['platforms'] {
  const byText = changed.filter(
    (file) => WINDOWS_TEXT.test(read(file) ?? '') || WINDOWS_TEXT.test(readBase(file) ?? ''),
  );
  const windows = sorted([...hits(changed, WINDOWS_INPUTS), ...byText, ...crates.map((crate) => `crate ${crate}`)]);
  return { windows: { needed: windows.length > 0, because: windows } };
}

const list = (files: readonly string[]): string => files.map((file) => `'${file}'`).join(' ');

function commandsFor(result: Omit<AffectedResult, 'commands' | 'heavy' | 'lintParts'>): Command[] {
  const out: Command[] = [];
  const v = result.vitest;
  const inProcess = [...v.node.files, ...v.unit.files];
  if (v.node.all && v.unit.all) out.push({ label: 'unit', command: 'pnpm test', heavy: false, rqClass: 'linux' });
  else if (inProcess.length > 0)
    out.push({
      label: 'unit',
      command: `pnpm exec vitest run --project node --project unit ${list(inProcess)}`,
      heavy: false,
      rqClass: 'linux',
    });
  if (v.browser.files.length > 0)
    out.push({
      label: 'browser',
      command: v.browser.all
        ? 'pnpm test:browser:chromium'
        : `pnpm exec vitest run --project browser --browser.name=chromium ${list(v.browser.files)}`,
      heavy: true,
      rqClass: 'linux',
    });
  if (v.server.files.length > 0)
    out.push({
      label: 'server',
      command: v.server.all ? 'pnpm server:test' : `pnpm server:test ${list(v.server.files)}`,
      heavy: true,
      rqClass: 'linux',
    });
  if (result.e2e.files.length > 0)
    out.push({
      label: 'e2e',
      command: result.e2e.all
        ? 'pnpm test:e2e --project=chromium'
        : `pnpm exec playwright test --project=chromium ${list(result.e2e.files)}`,
      heavy: true,
      rqClass: 'linux',
    });
  for (const check of result.checks)
    out.push({ label: check.name, command: check.command, heavy: check.heavy, rqClass: 'linux' });
  for (const crate of result.crates)
    out.push({
      label: `cargo ${crate}`,
      command: `cargo test --manifest-path ${CARGO_WORKSPACE}/Cargo.toml --locked -p ${crate}`,
      heavy: true,
      rqClass: 'linux',
    });
  if (result.platforms.windows.needed)
    out.push({
      label: 'windows',
      command: `cargo clippy --manifest-path ${CARGO_WORKSPACE}/Cargo.toml --locked --all-targets -- -D warnings; cargo test --manifest-path ${CARGO_WORKSPACE}/Cargo.toml --locked -p app-tool-host`,
      heavy: true,
      rqClass: 'windows',
    });
  return out;
}

/** The whole map for one change. Pure apart from `read`/`readBase`. */
export function computeAffected(input: AffectedInput): AffectedResult {
  const read: ReadFile =
    input.read ??
    ((file) => {
      const abs = path.join(input.root, file);
      return existsSync(abs) ? readFileSync(abs, 'utf8') : null;
    });
  const readBase = input.readBase ?? (() => null);
  const changed = sorted(input.changed);
  const graph = withSetupEdges(buildGraph(input.root, input.files, read), input.files);
  const reached = closure(changed, graph.importers, RUNTIME_EDGES, true);
  const vitest = selectVitest(graph, input.files, changed, reached);
  const e2e = selectE2e(graph, input.files, changed);
  const checks = selectChecks({ ...input, changed }, graph, read, e2e);
  const crates = selectCrates(changed, read);
  const platforms = selectPlatforms(changed, crates, read, readBase);
  const lintParts = checks.some((check) => check.name === 'lint') ? selectLintParts(graph, changed) : {};
  const partial = { changed, vitest, e2e, checks, crates, platforms, lintParts };
  const commands = commandsFor(partial);
  return { ...partial, commands, heavy: commands.some((command) => command.heavy) };
}

function git(args: readonly string[], root: string): string {
  return execFileSync('git', [...args], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

const lines = (text: string): string[] => text.split('\n').filter((line) => line !== '');

/** The change: base...HEAD, plus (unless `worktree` is false) staged, unstaged and untracked files. */
export function gitChanged(root: string, base: string, worktree: boolean): string[] {
  const out = new Set(lines(git(['diff', '--name-only', '--no-renames', `${base}...HEAD`], root)));
  if (worktree) {
    for (const file of lines(git(['diff', '--name-only', '--no-renames', 'HEAD'], root))) out.add(file);
    for (const file of lines(git(['ls-files', '-o', '--exclude-standard'], root))) out.add(file);
  }
  return sorted(out);
}

function count(selection: Selection, noun: string): string {
  if (selection.all)
    return `all ${String(selection.files.length)} ${noun} (${selection.reasons.slice(0, 3).join(', ')})`;
  if (selection.files.length === 0) return 'none';
  const shown = selection.files.slice(0, 6).join(', ');
  const more = selection.files.length > 6 ? `, … ${String(selection.files.length - 6)} more` : '';
  return `${String(selection.files.length)} ${noun}: ${shown}${more}`;
}

export function summary(result: AffectedResult, label: string): string {
  const out: string[] = [`affected: ${String(result.changed.length)} changed file(s), ${label}`];
  for (const name of ['node', 'unit', 'browser', 'server'] as const)
    out.push(`  vitest ${name.padEnd(8)} ${count(result.vitest[name], 'test files')}`);
  const areas = result.e2e.areas.length > 0 ? ` [areas: ${result.e2e.areas.join(', ')}]` : '';
  out.push(`  e2e             ${count(result.e2e, 'specs')}${areas}`);
  const cheap = result.checks.filter((check) => !check.heavy).map((check) => check.name);
  const heavy = result.checks.filter((check) => check.heavy);
  out.push(`  checks          ${cheap.length > 0 ? cheap.join(', ') : 'none'}`);
  for (const check of heavy)
    out.push(
      `  heavy check     ${check.name} (${check.because.slice(0, 3).join(', ')}${check.because.length > 3 ? ', …' : ''})`,
    );
  out.push(`  cargo           ${result.crates.length > 0 ? result.crates.join(', ') : 'none'}`);
  const platform = (p: Platform): string => (p.needed ? `yes (${p.because.slice(0, 3).join(', ')})` : 'no');
  out.push(`  windows shard   ${platform(result.platforms.windows)}`);
  out.push(`  heavy           ${result.heavy ? 'yes' : 'no'}`);
  return out.join('\n');
}

/** `--why <file>`: the import chain from the app's entry, and the tests that reach the file. */
function explain(root: string, files: readonly string[], file: string): number {
  const graph = withSetupEdges(buildGraph(root, files), files);
  const chain = importChain(graph, 'index.html', file, STATIC_EDGES);
  process.stdout.write(`boot path: ${chain === null ? 'not on it' : chain.join(' → ')}\n`);
  const reached = closure([file], graph.importers, RUNTIME_EDGES, true);
  for (const project of VITEST_PROJECTS) {
    const tests = projectTests(project, files).filter((test) => reached.has(test));
    const first = tests[0];
    if (first === undefined) continue;
    const via = importChain(graph, first, file, RUNTIME_EDGES) ?? [];
    process.stdout.write(`${project.name}: ${String(tests.length)} test file(s), e.g. ${via.join(' → ')}\n`);
  }
  return 0;
}

/** A file's text at a commit (null when it is not there), read on demand: the base side of a change. */
function showAt(root: string, commit: string): ReadFile {
  return (file) => {
    try {
      return execFileSync('git', ['show', `${commit}:${file}`], { cwd: root, encoding: 'utf8', stdio: 'pipe' });
    } catch {
      return null;
    }
  };
}

/** `--plan-dir`: the selection as plain files a shell script reads (scripts/t2.sh). */
function writePlan(dir: string, selection: ShardSelection, explanation: unknown): void {
  mkdirSync(dir, { recursive: true });
  const write = (name: string, rows: readonly string[]): void => {
    writeFileSync(path.join(dir, name), rows.length > 0 ? `${rows.join('\n')}\n` : '');
  };
  write(
    'shards',
    selection.shards.map((shard) => shard.name),
  );
  write(
    'why',
    selection.shards.map(
      (shard) =>
        `${shard.name}\t${shard.because.slice(0, 4).join(', ')}${shard.because.length > 4 ? `, … ${String(shard.because.length - 4)} more` : ''}`,
    ),
  );
  write('unit-files', selection.unit === null ? [] : selection.unit.all ? ['ALL'] : selection.unit.files);
  write('e2e-specs', selection.e2e === null ? [] : selection.e2e.all ? ['ALL'] : selection.e2e.specs);
  write(
    'cap-groups',
    selection.capabilities === null ? [] : selection.capabilities.all ? ['ALL'] : selection.capabilities.groups,
  );
  write(
    'outside-t3',
    selection.outsideT3.map((check) => `${check.name}\t${check.command}`),
  );
  writeFileSync(path.join(dir, 'explain.json'), `${JSON.stringify(explanation, null, 2)}\n`);
}

function main(argv: readonly string[]): number {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      base: { type: 'string' },
      rev: { type: 'string' },
      'no-worktree': { type: 'boolean' },
      files: { type: 'string' },
      json: { type: 'boolean' },
      out: { type: 'string' },
      why: { type: 'string' },
      shards: { type: 'boolean' },
      'plan-dir': { type: 'string' },
      explain: { type: 'boolean' },
    },
  });
  const root = REPO_ROOT;
  const base = values.base ?? process.env['AFFECTED_BASE'] ?? 'main';
  if (values.why !== undefined) {
    const tracked = lines(git(['ls-files', '-co', '--exclude-standard'], root)).filter((file) =>
      existsSync(path.join(root, file)),
    );
    return explain(root, tracked, values.why);
  }
  let result: AffectedResult;
  let label: string;
  if (values.rev !== undefined) {
    // A commit's tree, read from git: base..rev exactly, no working tree (scripts/t2.sh gates a commit this way).
    const tree = treeAt(root, values.rev);
    const changed =
      values.files !== undefined
        ? values.files.split(',').filter((f) => f.trim() !== '')
        : changedBetween(root, base, tree.commit);
    const mergeBase = git(['merge-base', base, tree.commit], root).trim();
    result = computeAffected({ root, files: tree.files, changed, read: tree.read, readBase: showAt(root, mergeBase) });
    label = `${base}..${values.rev}`;
  } else {
    const files = lines(git(['ls-files', '-co', '--exclude-standard'], root)).filter((file) =>
      existsSync(path.join(root, file)),
    );
    const changed =
      values.files !== undefined
        ? values.files
            .split(',')
            .map((file) => file.trim())
            .filter((file) => file !== '')
        : gitChanged(root, base, values['no-worktree'] !== true);
    const mergeBase = values.files !== undefined ? null : git(['merge-base', base, 'HEAD'], root).trim();
    const readBase: ReadFile = mergeBase === null ? () => null : showAt(root, mergeBase);
    result = computeAffected({ root, files, changed, readBase });
    label =
      values.files !== undefined
        ? 'from --files'
        : `${base}...HEAD${values['no-worktree'] === true ? '' : ' + working tree'}`;
  }
  const wantsShards = values.shards === true || values['plan-dir'] !== undefined || values.explain === true;
  const selection = wantsShards ? selectShards(result) : null;
  const explanation = selection === null ? null : explainMerge(base, values.rev ?? 'HEAD', result, selection);
  if (selection !== null && values['plan-dir'] !== undefined) writePlan(values['plan-dir'], selection, explanation);
  if (explanation !== null && values.explain === true) {
    process.stdout.write(
      values.json === true ? `${JSON.stringify(explanation, null, 2)}\n` : `${explainText(explanation)}\n`,
    );
    return 0;
  }
  const json = `${JSON.stringify(selection === null ? result : { ...result, shards: selection }, null, 2)}\n`;
  if (values.out !== undefined) writeFileSync(values.out, json);
  if (values.json === true) process.stdout.write(json);
  else {
    process.stdout.write(`${summary(result, label)}\n`);
    if (selection !== null) process.stdout.write(`${shardSummary(selection)}\n`);
  }
  return 0;
}

/** The shard selection, one line per shard (what `--shards` prints after the summary). */
export function shardSummary(selection: ShardSelection): string {
  const out = [`  t3 shards owed (${String(selection.shards.length)}):`];
  for (const shard of selection.shards)
    out.push(
      `    ${shard.name.padEnd(20)} ${shard.because.slice(0, 3).join(', ')}${shard.because.length > 3 ? ', …' : ''}`,
    );
  for (const check of selection.outsideT3) out.push(`    (not a t3 shard) ${check.name}: ${check.command}`);
  return out.join('\n');
}

if (import.meta.main) process.exitCode = main(process.argv.slice(2));
