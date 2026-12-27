/**
 * release — versioning and the changelog, changesets-style, without a dependency (docs/recipes/cut-a-release.md).
 *
 *  - Every user-visible change adds a fragment: `pnpm change <patch|minor|major> "What changed, for users"` writes
 *    `.changes/<date>-<slug>.md` (front matter `bump:`, then the entry in markdown). Commit it with the change.
 *  - Cutting a release: `pnpm release:version` takes every fragment, bumps the version by the largest bump (semver;
 *    in package.json only — tauri.conf.json reads it from there, and src-tauri/Cargo.toml stays 0.0.0 on purpose),
 *    writes the section to CHANGELOG.md (grouped by bump) and deletes the fragments. Commit, tag `v<version>`, push.
 *  - the tag job (docs/ci.md): `release:check v<version>` refuses a tag that does not match package.json or has no
 *    changelog section, and `release:notes <version>` prints that section as the release's notes.
 *
 * Usage: node scripts/release.ts change <patch|minor|major> <summary…>
 *        node scripts/release.ts version [--dry-run] [--date YYYY-MM-DD]
 *        node scripts/release.ts status
 *        node scripts/release.ts notes <version|v-tag>
 *        node scripts/release.ts check-tag <v-tag>
 */
import { pathToFileURL } from 'node:url';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { REPO_ROOT } from './lib/paths.ts';

export const CHANGES_DIR = '.changes';
export const CHANGELOG = 'CHANGELOG.md';
/** New sections go right below this line (newest first). */
export const CHANGELOG_MARKER = '<!-- release:next (new releases go below this line) -->';

export const BUMPS = ['patch', 'minor', 'major'] as const;
export type Bump = (typeof BUMPS)[number];

const HEADINGS: Readonly<Record<Bump, string>> = {
  major: 'Breaking changes',
  minor: 'New features',
  patch: 'Fixes and improvements',
};

export interface ChangeFragment {
  readonly file: string;
  readonly bump: Bump;
  readonly body: string;
}

export class ReleaseError extends Error {}

const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/;

export function bumpVersion(version: string, bump: Bump): string {
  const match = SEMVER.exec(version);
  if (match === null) throw new ReleaseError(`version ${version} is not x.y.z`);
  const [major, minor, patch] = [Number(match[1]), Number(match[2]), Number(match[3])];
  if (bump === 'major') return `${String(major + 1)}.0.0`;
  if (bump === 'minor') return `${String(major)}.${String(minor + 1)}.0`;
  return `${String(major)}.${String(minor)}.${String(patch + 1)}`;
}

export function parseFragment(file: string, text: string): ChangeFragment {
  const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text.replaceAll('\r\n', '\n'));
  if (match === null) throw new ReleaseError(`${file}: needs front matter (---\\nbump: minor\\n---)`);
  const bump = /^bump:\s*(\w+)\s*$/m.exec(match[1] ?? '')?.[1];
  if (!BUMPS.includes(bump as Bump)) throw new ReleaseError(`${file}: bump must be one of ${BUMPS.join(', ')}`);
  const body = (match[2] ?? '').trim();
  if (body === '') throw new ReleaseError(`${file}: the entry is empty`);
  return { file, bump: bump as Bump, body };
}

export function readFragments(root: string): ChangeFragment[] {
  const dir = path.join(root, CHANGES_DIR);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((file) => file.endsWith('.md') && file !== 'README.md')
    .sort()
    .map((file) => parseFragment(`${CHANGES_DIR}/${file}`, readFileSync(path.join(dir, file), 'utf8')));
}

export function largestBump(fragments: readonly ChangeFragment[]): Bump {
  return fragments.reduce<Bump>(
    (largest, fragment) => (BUMPS.indexOf(fragment.bump) > BUMPS.indexOf(largest) ? fragment.bump : largest),
    'patch',
  );
}

/** One release's changelog section: entries grouped by bump, largest first. */
export function changelogSection(version: string, date: string, fragments: readonly ChangeFragment[]): string {
  const groups = [...BUMPS].reverse().flatMap((bump) => {
    const entries = fragments.filter((fragment) => fragment.bump === bump);
    if (entries.length === 0) return [];
    const items = entries.map((entry) => `- ${entry.body.replaceAll('\n', '\n  ')}`);
    return [`### ${HEADINGS[bump]}`, '', ...items, ''];
  });
  return [`## ${version} — ${date}`, '', ...groups].join('\n');
}

export function insertSection(changelog: string, section: string): string {
  const at = changelog.indexOf(CHANGELOG_MARKER);
  if (at === -1) throw new ReleaseError(`${CHANGELOG} lost its marker line: ${CHANGELOG_MARKER}`);
  const end = at + CHANGELOG_MARKER.length;
  return `${changelog.slice(0, end)}\n\n${section.trimEnd()}\n${changelog.slice(end).replace(/^\n*/, '\n')}`;
}

/** The section of one version (without its heading), or undefined. */
export function sectionOf(changelog: string, version: string): string | undefined {
  const lines = changelog.split('\n');
  const start = lines.findIndex((line) => line.startsWith(`## ${version} `) || line === `## ${version}`);
  if (start === -1) return undefined;
  const next = lines.findIndex((line, index) => index > start && line.startsWith('## '));
  return lines
    .slice(start + 1, next === -1 ? undefined : next)
    .join('\n')
    .trim();
}

/** package.json with its `version` replaced, formatting untouched. */
export function setPackageVersion(packageJson: string, version: string): string {
  const updated = packageJson.replace(/^(\s*"version":\s*")[^"]*(")/m, `$1${version}$2`);
  if (updated === packageJson && !packageJson.includes(`"version": "${version}"`))
    throw new ReleaseError('package.json has no "version" field');
  return updated;
}

function readVersion(root: string): string {
  const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')) as { version?: unknown };
  if (typeof pkg.version !== 'string') throw new ReleaseError('package.json has no version');
  return pkg.version;
}

const slugify = (text: string): string =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48) || 'change';

export function addChange(root: string, bump: string, summary: string, date: string): string {
  if (!BUMPS.includes(bump as Bump)) throw new ReleaseError(`bump must be one of ${BUMPS.join(', ')}`);
  if (summary.trim() === '') throw new ReleaseError('give a summary: what changed, in words for users');
  const dir = path.join(root, CHANGES_DIR);
  mkdirSync(dir, { recursive: true });
  const base = `${date.replaceAll('-', '')}-${slugify(summary)}`;
  let file = `${base}.md`;
  for (let n = 2; existsSync(path.join(dir, file)); n += 1) file = `${base}-${String(n)}.md`;
  writeFileSync(path.join(dir, file), `---\nbump: ${bump}\n---\n\n${summary.trim()}\n`);
  return `${CHANGES_DIR}/${file}`;
}

export interface VersionResult {
  readonly from: string;
  readonly to: string;
  readonly section: string;
  readonly consumed: readonly string[];
}

export function cutVersion(root: string, date: string, dryRun: boolean): VersionResult {
  const fragments = readFragments(root);
  if (fragments.length === 0) throw new ReleaseError(`no change fragments in ${CHANGES_DIR}/ (pnpm change …)`);
  const from = readVersion(root);
  const to = bumpVersion(from, largestBump(fragments));
  const section = changelogSection(to, date, fragments);
  const changelogPath = path.join(root, CHANGELOG);
  const changelog = readFileSync(changelogPath, 'utf8');
  if (sectionOf(changelog, to) !== undefined) throw new ReleaseError(`${CHANGELOG} already has ${to}`);
  const next = insertSection(changelog, section);
  if (!dryRun) {
    const pkgPath = path.join(root, 'package.json');
    // The command and the engine carry the app's version too: a command only joins an engine of its own version.
    for (const manifest of [
      pkgPath,
      path.join(root, 'packages', 'cli', 'package.json'),
      path.join(root, 'server', 'package.json'),
    ])
      if (existsSync(manifest)) writeFileSync(manifest, setPackageVersion(readFileSync(manifest, 'utf8'), to));
    writeFileSync(changelogPath, next);
    for (const fragment of fragments) rmSync(path.join(root, fragment.file));
  }
  return { from, to, section, consumed: fragments.map((fragment) => fragment.file) };
}

/** Problems with releasing `tag` from this tree (empty = fine). */
export function tagProblems(root: string, tag: string): string[] {
  const version = readVersion(root);
  const problems: string[] = [];
  if (tag !== `v${version}`)
    problems.push(`tag ${tag} does not match package.json version ${version} (expected v${version})`);
  const changelog = existsSync(path.join(root, CHANGELOG)) ? readFileSync(path.join(root, CHANGELOG), 'utf8') : '';
  if (sectionOf(changelog, version) === undefined) problems.push(`${CHANGELOG} has no section for ${version}`);
  const pending = readFragments(root);
  if (pending.length > 0)
    problems.push(`${String(pending.length)} change fragment(s) not released yet (run pnpm release:version first)`);
  return problems;
}

const today = (): string => new Date().toISOString().slice(0, 10);

function main(): void {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { 'dry-run': { type: 'boolean', default: false }, date: { type: 'string' } },
  });
  const [command, ...rest] = positionals;
  const date = values.date ?? today();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new ReleaseError('--date must be YYYY-MM-DD');
  switch (command) {
    case 'change': {
      const [bump = '', ...words] = rest;
      console.log(`release: wrote ${addChange(REPO_ROOT, bump, words.join(' '), date)} — commit it with the change`);
      return;
    }
    case 'status': {
      const fragments = readFragments(REPO_ROOT);
      const version = readVersion(REPO_ROOT);
      if (fragments.length === 0) {
        console.log(`release: ${version}, nothing pending`);
        return;
      }
      console.log(
        `release: ${version} → ${bumpVersion(version, largestBump(fragments))} on release (${String(fragments.length)} change(s)):`,
      );
      for (const fragment of fragments) console.log(`  ${fragment.bump.padEnd(5)}  ${fragment.file}`);
      return;
    }
    case 'version': {
      const result = cutVersion(REPO_ROOT, date, values['dry-run']);
      console.log(result.section);
      console.log(
        values['dry-run']
          ? `release: --dry-run, ${result.from} → ${result.to}; nothing written`
          : `release: ${result.from} → ${result.to}; ${CHANGELOG} and package.json updated, ${String(result.consumed.length)} fragment(s) removed. Commit, then tag v${result.to}.`,
      );
      return;
    }
    case 'notes': {
      const version = (rest[0] ?? readVersion(REPO_ROOT)).replace(/^v/, '');
      const section = sectionOf(readFileSync(path.join(REPO_ROOT, CHANGELOG), 'utf8'), version);
      if (section === undefined) throw new ReleaseError(`${CHANGELOG} has no section for ${version}`);
      console.log(section);
      return;
    }
    case 'check-tag': {
      const tag = rest[0];
      if (tag === undefined) throw new ReleaseError('usage: release.ts check-tag v<version>');
      const problems = tagProblems(REPO_ROOT, tag);
      if (problems.length > 0) throw new ReleaseError(problems.join('\n'));
      console.log(`release: ${tag} matches package.json and ${CHANGELOG}`);
      return;
    }
    default:
      throw new ReleaseError('usage: release.ts change|version|status|notes|check-tag (scripts/release.ts header)');
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    main();
  } catch (error) {
    if (!(error instanceof ReleaseError)) throw error;
    console.error(`release: ${error.message}`);
    process.exit(1);
  }
}
