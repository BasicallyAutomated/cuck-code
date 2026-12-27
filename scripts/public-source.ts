/**
 * The published source as a git repository (docs/release.md): each release is ONE commit of the public snapshot
 * (scripts/private-infra-snapshot.ts) on `main`, tagged `v<version>`. That one history is what the public repository
 * holds, what the site serves at `/source.git`, and what every download carries as `source.bundle`, so a person's own
 * version of the app, started from any of them, merges the next release from any other.
 *
 *   <repo>            a bare repository, made when missing, ready to be served as plain files (`update-server-info`)
 *   <bundle>          the same history in one file (default: `source.bundle` beside the repository)
 *
 * A version already published is never rewritten: the same files again change nothing, other files are refused. Nor is
 * a release made that people's databases could not go on to: a migration that reads otherwise than in the release
 * before has to be listed (./published-migrations.ts).
 * It never uploads or pushes.
 *
 * Usage: node scripts/public-source.ts --tree <snapshot folder> --repo <bare repository> [--bundle <file>] [--date <ISO>]
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import type { BrandConfig } from '../brand/types.ts';
import { loadBrand } from './lib/load-brand.ts';
import { listOf, unlistedMigrations } from './published-migrations.ts';

const BRANCH = 'refs/heads/main';

export interface PublishedSource {
  readonly version: string;
  readonly commit: string;
  /** False: this version was published before, with the same files. */
  readonly made: boolean;
}

export function publishSource(options: {
  readonly tree: string;
  readonly repo: string;
  readonly bundle: string;
  readonly brand: BrandConfig;
  readonly date?: string;
}): PublishedSource {
  const { brand } = options;
  const tree = path.resolve(options.tree);
  const repo = path.resolve(options.repo);
  const { version } = JSON.parse(readFileSync(path.join(tree, 'package.json'), 'utf8')) as { version: string };
  const who = {
    name: brand.app.legal?.entity ?? brand.app.name,
    email: `noreply@${new URL(brand.app.homepage).hostname}`,
  };
  const date = options.date ?? new Date().toISOString();
  const work = mkdtempSync(path.join(tmpdir(), 'public-source-'));
  // Nobody's own git settings: the same files make the same repository on any machine.
  const env = {
    PATH: process.env['PATH'] ?? '/usr/bin:/bin',
    HOME: work,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_DIR: repo,
    GIT_INDEX_FILE: path.join(work, 'index'),
    GIT_AUTHOR_NAME: who.name,
    GIT_AUTHOR_EMAIL: who.email,
    GIT_AUTHOR_DATE: date,
    GIT_COMMITTER_NAME: who.name,
    GIT_COMMITTER_EMAIL: who.email,
    GIT_COMMITTER_DATE: date,
  };
  const git = (args: readonly string[], cwd = repo): string =>
    execFileSync('git', args, { cwd, env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).trim();
  const commitOf = (ref: string): string | null => {
    try {
      return git(['rev-parse', '--verify', '-q', `${ref}^{commit}`]);
    } catch {
      return null;
    }
  };
  try {
    if (!existsSync(path.join(repo, 'HEAD'))) {
      mkdirSync(repo, { recursive: true });
      git(['init', '--quiet', '--bare', '--template=', '--initial-branch=main', repo]);
    }
    // Forced: what the snapshot holds ships, whatever its own .gitignore says.
    git(['--work-tree', tree, 'add', '--all', '--force', '.'], tree);
    const files = git(['write-tree']);
    const tag = `refs/tags/v${version}`;
    const before = commitOf(tag);
    if (before !== null && git(['rev-parse', `${before}^{tree}`]) !== files)
      throw new Error(`v${version} is already published with other files: give the release a new version`);
    let commit = before;
    if (commit === null) {
      const parent = commitOf(BRANCH);
      const stuck = parent === null ? [] : unlistedMigrations(repo, parent, tree, listOf(tree));
      if (stuck.length > 0)
        throw new Error(
          `an app of the release before would not start on this one: ${stuck.join(', ')} changed. ` +
            'List what it recorded first (node scripts/published-migrations.ts)',
        );
      const message = `${brand.app.name} ${version}`;
      commit = git(['commit-tree', files, ...(parent === null ? [] : ['-p', parent]), '-m', message]);
      git(['update-ref', BRANCH, commit]);
      git(['update-ref', tag, commit]);
    }
    // A pack per release, never one big new one: whoever fetches by plain files gets only the new release's.
    git(['repack', '-d', '--quiet']);
    git(['update-server-info']);
    mkdirSync(path.dirname(path.resolve(options.bundle)), { recursive: true });
    git(['bundle', 'create', '--quiet', path.resolve(options.bundle), BRANCH, '--tags']);
    return { version, commit, made: before === null };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      tree: { type: 'string' },
      repo: { type: 'string' },
      bundle: { type: 'string' },
      date: { type: 'string' },
    },
  });
  if (values.tree === undefined || values.repo === undefined)
    throw new Error('usage: node scripts/public-source.ts --tree <snapshot folder> --repo <bare repository>');
  const { brand } = await loadBrand();
  const bundle = values.bundle ?? path.join(path.dirname(path.resolve(values.repo)), 'source.bundle');
  const result = publishSource({
    tree: values.tree,
    repo: values.repo,
    bundle,
    brand,
    ...(values.date === undefined ? {} : { date: values.date }),
  });
  console.log(
    `public source: v${result.version} is ${result.commit}${result.made ? '' : ' (published before, unchanged)'}; ${bundle}`,
  );
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();
