/**
 * D.7: the plan of this app's own deployment, derived from a real git repo (./self-plan-rules.ts over ./self-plan-git.ts).
 * Each refusal has its case, and the negative controls show the checks are the ones that refuse: the same commits
 * with the edit removed plan fine, and a commit on main that does not follow the running build is refused only for
 * that.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { execGit } from './self-plan-git.ts';
import { classifyDeploy } from '../../../deploy-runner/src/classify.ts';
import { migrationOf } from '../../../deploy-runner/src/self-plan.ts';
import {
  buildIdOf,
  deployPlanOf,
  deriveSelfPlan,
  OUTSIDE_PREFIX,
  samePlan,
  SCHEMA_IN_CODE,
  type SelfPlan,
} from './self-plan-rules.ts';

const repo = mkdtempSync(join(tmpdir(), 'self-plan-'));
const git = (...args: string[]): string =>
  execFileSync('git', ['-C', repo, ...args], {
    encoding: 'utf8',
    env: {
      PATH: process.env['PATH'] ?? '/usr/bin:/bin',
      GIT_AUTHOR_NAME: 't',
      GIT_AUTHOR_EMAIL: 't@example.invalid',
      GIT_COMMITTER_NAME: 't',
      GIT_COMMITTER_EMAIL: 't@example.invalid',
    },
  }).trim();
const write = (path: string, text: string): void => {
  mkdirSync(join(repo, path, '..'), { recursive: true });
  writeFileSync(join(repo, path), text);
};
const commit = (subject: string): string => {
  git('add', '-A');
  git('commit', '-q', '-m', subject);
  return git('rev-parse', 'HEAD');
};

git('init', '-q', '-b', 'main');
write('server/core/db/migrations/0001_core.sql', 'create table a (id text primary key);\n');
write('README.md', 'one\n');
const c0 = commit('the running build');
write('server/features/notes/migrations/0001_notes.sql', 'create table notes (id text primary key, body text);\n');
write('server/features/memory/documents/migrations/0002_docs.sql', 'alter table docs add column kept text;\n');
write('server/core/db/migrations/0002_more.sql', 'create index a_id on a (id);\n');
const c1 = commit('adds notes');
write('README.md', 'two\n');
const c2 = commit('docs only');
git('checkout', '-q', '-b', 'side');
write('README.md', 'side\n');
const side = commit('not on main');
git('checkout', '-q', 'main');
git('checkout', '-q', '-b', 'edits');
write('server/core/db/migrations/0001_core.sql', 'create table a (id text primary key, extra text);\n');
const edited = commit('edits an applied migration');
git('checkout', '-q', 'main');

afterAll(() => {
  rmSync(repo, { recursive: true, force: true });
});

const plan = (from: string | null, to: string, branch = 'main') =>
  deriveSelfPlan(execGit(), { repo, branch, from, to });

describe('the plan of this app’s own deployment, from the code', () => {
  it('names both builds, the commits and each added migration, in a fixed order, with its text', async () => {
    const got = await plan(buildIdOf(c0), c2);
    expect(got.kind).toBe('plan');
    const p = got as SelfPlan;
    expect(p).toMatchObject({ from: buildIdOf(c0), to: buildIdOf(c2), version: buildIdOf(c2), commitCount: 2 });
    expect(p.commits.map((c) => c.subject)).toEqual(['docs only', 'adds notes']);
    expect(p.migrations.map((m) => `${m.module}/${m.file}`)).toEqual([
      'core/0002_more.sql',
      'memory/documents/0002_docs.sql',
      'notes/0001_notes.sql',
    ]);
    expect(p.schemaSql).toContain('-- notes/0001_notes\ncreate table notes');
    expect(p.schemaSql.indexOf('core/0002_more')).toBeLessThan(p.schemaSql.indexOf('notes/0001_notes'));
    // The same derivation twice is the same plan: what the runner's plan check compares.
    expect(samePlan(p, (await plan(buildIdOf(c0), 'main')) as SelfPlan)).toBe(true);
    // A build with no migration between it and the next: no schema.
    expect(((await plan(buildIdOf(c1), c2)) as SelfPlan).schemaSql).toBe('');
  });

  it('refuses a build with no id, a commit off main, an older or the same build, and an edited migration', async () => {
    expect(await plan(null, c2)).toMatchObject({ kind: 'refused', code: 'self_from_unknown' });
    expect(await plan('chat-a5345be3', c2)).toMatchObject({ kind: 'refused', code: 'self_from_unknown' });
    expect(await plan(buildIdOf(c0), side)).toMatchObject({ kind: 'refused', code: 'self_not_on_main' });
    expect(await plan(buildIdOf(c0), '--output=x')).toMatchObject({ kind: 'refused', code: 'self_unknown_version' });
    expect(await plan(buildIdOf(c2), c0)).toMatchObject({ kind: 'refused', code: 'self_not_newer' });
    expect(await plan(buildIdOf(c2), c2)).toMatchObject({ kind: 'refused', code: 'self_same_build' });
    // On its own branch the edit is the only thing wrong: refused for it.
    expect(await plan(buildIdOf(c0), edited, 'edits')).toMatchObject({
      kind: 'refused',
      code: 'self_migration_edited',
    });
    // Negative control: the same branch from a build AFTER the edit's parent… is still an edit of an applied file;
    // from c0 to that branch's parent (no edit) it plans.
    expect((await plan(buildIdOf(c0), git('rev-parse', `${edited}~1`), 'edits')).kind).toBe('plan');
  });

  it('refuses a deploy while a ref is named like one of its commits (git would read the ref instead)', async () => {
    // The trap is real: git reads a ref before an abbreviated object name.
    const hex = c0.slice(0, 12);
    git('branch', hex, c1);
    try {
      expect(git('rev-parse', '--verify', `${hex}^{commit}`)).toBe(c1);
      expect(await plan(buildIdOf(c0), c2.slice(0, 12))).toMatchObject({ kind: 'refused', code: 'self_ref_shadows' });
    } finally {
      git('branch', '-D', hex);
    }
    // Negative control: without the planted ref the same request plans every migration between the real builds.
    const p = (await plan(buildIdOf(c0), c2.slice(0, 12))) as SelfPlan;
    expect(p.kind).toBe('plan');
    expect(p.fromCommit).toBe(c0);
    expect(p.toCommit).toBe(c2);
    expect(p.migrations).toHaveLength(3);
    // A ref off the branch is never a target; a build id is.
    expect(await plan(buildIdOf(c0), 'side')).toMatchObject({ kind: 'refused', code: 'self_not_on_main' });
    expect((await plan(buildIdOf(c0), buildIdOf(c2))).kind).toBe('plan');
  });

  it('makes a change to a schema the code makes at start not reversible', async () => {
    git('checkout', '-q', '-b', 'in-code', c2);
    write(SCHEMA_IN_CODE[0] ?? '', 'export const SCHEMA = "create table journal (seq integer, kind text)";\n');
    const changed = commit('changes the journal schema');
    write('packages/agent-runtime/src/other.ts', 'export const x = 1;\n');
    const other = commit('another file');
    git('checkout', '-q', 'main');
    const p = (await plan(buildIdOf(c2), changed, 'in-code')) as SelfPlan;
    expect(p.schemaOutsideMigrations).toEqual([SCHEMA_IN_CODE[0]]);
    expect(classifyDeploy(deployPlanOf(p)).reversible).toBe(false);
    expect(deployPlanOf(p).dataMigrations?.[0]).toBe(`${OUTSIDE_PREFIX}${SCHEMA_IN_CODE[0] ?? ''}`);
    // Negative control: a change to any other file plans reversible (no schema, nothing outside).
    const q = (await plan(buildIdOf(changed), other, 'in-code')) as SelfPlan;
    expect(q.schemaOutsideMigrations).toEqual([]);
    expect(classifyDeploy(deployPlanOf(q)).reversible).toBe(true);
    expect(samePlan(p, q)).toBe(false);
  });

  it('lists every file of this repo that makes a SQLite schema in code', () => {
    const root = join(import.meta.dirname, '..', '..', '..');
    const found: string[] = [];
    const walk = (dir: string): void => {
      for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
        const path = dir === '' ? entry.name : `${dir}/${entry.name}`;
        if (entry.isDirectory()) {
          if (!['node_modules', 'dist', 'migrations', 'testing', 'fixtures', '.git'].includes(entry.name)) walk(path);
          continue;
        }
        if (!/\.(ts|mts)$/.test(entry.name) || /\.test\.|verify|mock/.test(entry.name)) continue;
        if (/\b(create|alter|drop)\s+table\b/i.test(readFileSync(join(root, path), 'utf8'))) found.push(path);
      }
    };
    for (const dir of ['server', 'packages']) walk(dir);
    // The runner's own files run on the host, never in the app's container; the classifier only reads SQL text.
    const inApp = found.filter((path) => !path.startsWith('deploy-runner/'));
    expect(inApp.sort()).toEqual([...SCHEMA_IN_CODE].sort());
  });

  it('reads migration paths and nothing else as migrations', () => {
    expect(migrationOf('server/core/db/migrations/0001_core.sql')).toEqual({ module: 'core', name: '0001_core' });
    expect(migrationOf('server/features/memory/documents/migrations/0002_docs.sql')).toEqual({
      module: 'memory/documents',
      name: '0002_docs',
    });
    expect(migrationOf('server/features/notes/migrations/readme.md')).toBeNull();
    expect(migrationOf('docs/migrations/0001.sql')).toBeNull();
  });
});
