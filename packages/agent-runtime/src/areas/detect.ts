/**
 * `detectAreas`: the areas a repository suggests, from its workspace declarations. Pure: the file list comes in, and
 * the only reads are the few small manifests named through `readFile`, so the server (over a tool host), the CLI
 * (over the disk) and tests (over a fixture) run the same code.
 *
 * 1. Workspace globs: `pnpm-workspace.yaml` `packages:`, the root package.json `workspaces` (an array, or
 *    `{ packages }`), and the root Cargo.toml `[workspace] members` (minus `exclude`). A `!glob` excludes. A folder is
 *    an area when it matches a glob of its declaration and holds that declaration's manifest (package.json for pnpm
 *    and npm, Cargo.toml for Cargo). Source `workspace`.
 * 2. No declaration at all: every folder holding its own manifest (package.json, Cargo.toml, pyproject.toml, go.mod)
 *    AND a README. Source `manifest`.
 * 3. Areas never nest: a folder inside another area (a plugin's own `web/package.json`) stays part of the outer one.
 * 4. Test fixtures come back `ignored`: a path segment or the package name starting with fixture / broken / test /
 *    example / demo, or a `"private": true` package whose name or description says fixture or test.
 *
 * Hidden folders (`.claude/worktrees/*`, `.git`) and build or dependency folders (node_modules, dist, target, …) are
 * never looked in. The result is sorted by path.
 */
import type { AreaKind, AreaSuggestion, DetectAreasInput } from './types.ts';

const MANIFESTS = ['package.json', 'Cargo.toml', 'pyproject.toml', 'go.mod'] as const;
const SKIPPED_SEGMENTS: ReadonlySet<string> = new Set([
  'node_modules',
  'bower_components',
  'vendor',
  'target',
  'dist',
  'build',
  'out',
  'coverage',
]);
const KIND_BY_PARENT: Readonly<Record<string, AreaKind>> = {
  apps: 'app',
  app: 'app',
  packages: 'package',
  libs: 'package',
  lib: 'package',
  crates: 'package',
  modules: 'package',
  plugins: 'plugin',
  extensions: 'plugin',
  addons: 'plugin',
  services: 'service',
};
const FIXTURE_NAME = /^(fixture|broken|test|example|demo)/i;
const FIXTURE_WORDS = /\b(fixtures?|tests?|testing)\b/i;

interface Glob {
  readonly manifest: 'package.json' | 'Cargo.toml';
  readonly pattern: RegExp;
  readonly negative: boolean;
}

function dirOf(path: string): string {
  const slash = path.lastIndexOf('/');
  return slash < 0 ? '' : path.slice(0, slash);
}

function baseOf(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

function cleanPath(path: string): string {
  return path
    .replace(/^(\.\/)+/, '')
    .replace(/^\/+/, '')
    .replace(/\/+$/, '');
}

function skipped(dir: string): boolean {
  return dir.split('/').some((segment) => segment.startsWith('.') || SKIPPED_SEGMENTS.has(segment));
}

/** A workspace glob (a folder pattern) as a whole-path regex: `*` one segment's characters, `**` any depth. */
export function globToRegExp(glob: string): RegExp {
  const g = cleanPath(glob);
  let source = '';
  let inBraces = false;
  for (let i = 0; i < g.length; i += 1) {
    const c = g[i] ?? '';
    if (g.startsWith('**/', i)) {
      source += '(?:.*/)?';
      i += 2;
    } else if (g.startsWith('/**', i) && i + 3 === g.length) {
      source += '(?:/.*)?';
      i += 2;
    } else if (g.startsWith('**', i)) {
      source += '.*';
      i += 1;
    } else if (c === '*') source += '[^/]*';
    else if (c === '?') source += '[^/]';
    else if (c === '{') {
      inBraces = true;
      source += '(?:';
    } else if (c === '}' && inBraces) {
      inBraces = false;
      source += ')';
    } else if (c === ',' && inBraces) source += '|';
    else source += c.replace(/[.+^$()|[\]\\{}]/g, '\\$&');
  }
  return new RegExp(`^${source}$`);
}

function toGlobs(patterns: readonly string[], manifest: Glob['manifest'], excludes: readonly string[] = []): Glob[] {
  const globs: Glob[] = [];
  for (const raw of [...patterns, ...excludes.map((e) => `!${e}`)]) {
    const negative = raw.startsWith('!');
    const glob = cleanPath(negative ? raw.slice(1) : raw).replace(/\/(package\.json|Cargo\.toml)$/, '');
    if (glob.length > 0) globs.push({ manifest, pattern: globToRegExp(glob), negative });
  }
  return globs;
}

function unquote(value: string): string {
  const v = value.trim();
  return /^(['"]).*\1$/.test(v) ? v.slice(1, -1) : v;
}

function stripYamlComment(line: string): string {
  return line.replace(/(^|\s)#.*$/, '');
}

/** `packages:` of a pnpm-workspace.yaml: a block list or a flow list. Other keys are ignored. */
export function pnpmWorkspaceGlobs(text: string): string[] {
  const out: string[] = [];
  let inPackages = false;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = stripYamlComment(rawLine);
    if (line.trim().length === 0) continue;
    const key = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(line);
    if (key !== null) {
      inPackages = key[1] === 'packages';
      const rest = key[2]?.trim() ?? '';
      if (inPackages && rest.startsWith('[')) {
        out.push(
          ...rest
            .replace(/^\[|\]$/g, '')
            .split(',')
            .map(unquote)
            .filter((g) => g.length > 0),
        );
        inPackages = false;
      }
      continue;
    }
    const item = /^\s*-\s*(.+)$/.exec(line);
    if (inPackages && item?.[1] !== undefined) out.push(unquote(item[1]));
  }
  return out;
}

function parseJson(text: string | null): Record<string, unknown> | null {
  if (text === null) return null;
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
}

/** The root package.json's `workspaces` (npm, yarn, bun): an array of globs, or `{ packages: [...] }`. */
export function packageJsonWorkspaceGlobs(manifest: Record<string, unknown> | null): string[] {
  const workspaces = manifest?.['workspaces'];
  if (Array.isArray(workspaces)) return strings(workspaces);
  if (typeof workspaces === 'object' && workspaces !== null) {
    return strings((workspaces as Record<string, unknown>)['packages']);
  }
  return [];
}

/** One TOML section's text (`[workspace]`, `[package]`): from its header to the next header. */
function tomlSection(text: string, name: string): string | null {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((line) => line.trim() === `[${name}]`);
  if (start < 0) return null;
  const end = lines.findIndex((line, i) => i > start && /^\s*\[/.test(line));
  return lines.slice(start + 1, end < 0 ? undefined : end).join('\n');
}

function tomlArray(section: string, key: string): string[] {
  const match = new RegExp(`^\\s*${key}\\s*=\\s*\\[([\\s\\S]*?)\\]`, 'm').exec(section);
  if (match?.[1] === undefined) return [];
  return [...match[1].replace(/#.*$/gm, '').matchAll(/"([^"]*)"|'([^']*)'/g)].map((m) => m[1] ?? m[2] ?? '');
}

function tomlString(section: string, key: string): string | null {
  const match = new RegExp(`^\\s*${key}\\s*=\\s*["']([^"']*)["']`, 'm').exec(section);
  return match?.[1] ?? null;
}

/** The root Cargo.toml's `[workspace] members` and `exclude`. */
export function cargoWorkspaceGlobs(text: string): { readonly members: string[]; readonly exclude: string[] } {
  const section = tomlSection(text, 'workspace');
  if (section === null) return { members: [], exclude: [] };
  return { members: tomlArray(section, 'members'), exclude: tomlArray(section, 'exclude') };
}

async function read(input: DetectAreasInput, path: string): Promise<string | null> {
  try {
    return await input.readFile(path);
  } catch {
    return null;
  }
}

function kindOf(path: string): AreaKind {
  const parents = path.split('/').slice(0, -1);
  for (const segment of parents) {
    const kind = KIND_BY_PARENT[segment.toLowerCase()];
    if (kind !== undefined) return kind;
  }
  return 'other';
}

function looksLikeFixture(path: string, name: string, manifest: Record<string, unknown> | null): boolean {
  const unscoped = name.slice(name.lastIndexOf('/') + 1);
  if (path.split('/').some((segment) => FIXTURE_NAME.test(segment)) || FIXTURE_NAME.test(unscoped)) return true;
  if (manifest?.['private'] !== true) return false;
  const description = typeof manifest['description'] === 'string' ? manifest['description'] : '';
  return FIXTURE_WORDS.test(unscoped.replace(/[-_.]/g, ' ')) || FIXTURE_WORDS.test(description);
}

/** The repo's suggested areas, sorted by path (module comment). */
export async function detectAreas(input: DetectAreasInput): Promise<AreaSuggestion[]> {
  const files = new Set(input.paths.map(cleanPath).filter((p) => p.length > 0));
  const manifestsByDir = new Map<string, Set<string>>();
  const readmeDirs = new Set<string>();
  for (const file of files) {
    const dir = dirOf(file);
    if (dir === '' || skipped(dir)) continue;
    const base = baseOf(file);
    if ((MANIFESTS as readonly string[]).includes(base)) {
      const set = manifestsByDir.get(dir) ?? new Set<string>();
      set.add(base);
      manifestsByDir.set(dir, set);
    }
    if (/^readme(\.|$)/i.test(base)) readmeDirs.add(dir);
  }

  const globs: Glob[] = [];
  if (files.has('pnpm-workspace.yaml')) {
    globs.push(...toGlobs(pnpmWorkspaceGlobs((await read(input, 'pnpm-workspace.yaml')) ?? ''), 'package.json'));
  }
  if (files.has('package.json')) {
    globs.push(...toGlobs(packageJsonWorkspaceGlobs(parseJson(await read(input, 'package.json'))), 'package.json'));
  }
  if (files.has('Cargo.toml')) {
    const cargo = cargoWorkspaceGlobs((await read(input, 'Cargo.toml')) ?? '');
    globs.push(...toGlobs(cargo.members, 'Cargo.toml', cargo.exclude));
  }

  const candidates: { dir: string; source: AreaSuggestion['source'] }[] = [];
  for (const [dir, manifests] of manifestsByDir) {
    if (globs.length > 0) {
      const matches = (['package.json', 'Cargo.toml'] as const).some((manifest) => {
        if (!manifests.has(manifest)) return false;
        const own = globs.filter((g) => g.manifest === manifest);
        return (
          own.some((g) => !g.negative && g.pattern.test(dir)) && !own.some((g) => g.negative && g.pattern.test(dir))
        );
      });
      if (matches) candidates.push({ dir, source: 'workspace' });
    } else if (readmeDirs.has(dir)) {
      candidates.push({ dir, source: 'manifest' });
    }
  }

  // The outermost folder wins: shallow first, and a folder inside a kept one is part of it.
  candidates.sort((a, b) => a.dir.split('/').length - b.dir.split('/').length || (a.dir < b.dir ? -1 : 1));
  const kept: typeof candidates = [];
  for (const candidate of candidates) {
    if (!kept.some((k) => candidate.dir.startsWith(`${k.dir}/`))) kept.push(candidate);
  }

  const out: AreaSuggestion[] = [];
  for (const { dir, source } of kept) {
    const manifests = manifestsByDir.get(dir) ?? new Set<string>();
    const pkg = manifests.has('package.json') ? parseJson(await read(input, `${dir}/package.json`)) : null;
    let name = typeof pkg?.['name'] === 'string' && pkg['name'].length > 0 ? pkg['name'] : null;
    if (name === null && manifests.has('Cargo.toml')) {
      const section = tomlSection((await read(input, `${dir}/Cargo.toml`)) ?? '', 'package');
      name = section === null ? null : tomlString(section, 'name');
    }
    const finalName = name ?? baseOf(dir);
    out.push({
      path: dir,
      name: finalName,
      kind: kindOf(dir),
      status: looksLikeFixture(dir, finalName, pkg) ? 'ignored' : 'suggested',
      source,
    });
  }
  return out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}
