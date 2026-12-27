/**
 * The app deploying itself works out its plan from git (deploy-runner/src/self-plan.ts), against a REAL repository:
 * which commits are new, which migrations they add (in plan order, each closed on its own), the refusals (not on the
 * branch, not newer, the same build, an edited or misnamed migration, an unknown running build), and the runner's
 * plan-check, which refuses a request whose plan is not exactly the derived one.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { parsePlanFile } from '../../../deploy-runner/plan-check.ts';
import {
  buildIdOf,
  checkSelfPlan,
  deriveSelfPlan,
  planSql,
  type PlanFile,
  type SelfPlan,
  type SelfPlanRefusal,
} from '../../../deploy-runner/src/self-plan.ts';
import { gitPort } from '../../../deploy-runner/src/self-plan-git.ts';
import { classifyDeploy } from '../../../deploy-runner/src/classify.ts';

const git = gitPort();
let repo = '';
const commits: Record<string, string> = {};

function run(...args: string[]): string {
  return execFileSync('git', ['-C', repo, ...args], {
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Test',
      GIT_AUTHOR_EMAIL: 'test@example.test',
      GIT_COMMITTER_NAME: 'Test',
      GIT_COMMITTER_EMAIL: 'test@example.test',
      GIT_CONFIG_NOSYSTEM: '1',
      HOME: repo,
    },
  }).trim();
}

function write(path: string, text: string): void {
  const file = join(repo, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

function commit(name: string, files: Record<string, string>): string {
  for (const [path, text] of Object.entries(files)) write(path, text);
  run('add', '-A');
  run('commit', '-q', '-m', `${name}: a subject with "quotes" and <b>markup</b>`);
  commits[name] = run('rev-parse', 'HEAD');
  return commits[name];
}

const id = (name: string): string => buildIdOf(commits[name] ?? '');
const plan = (result: SelfPlan | SelfPlanRefusal): SelfPlan => {
  if (!result.ok) throw new Error(`refused: ${result.code} ${result.message}`);
  return result;
};
const code = (result: { readonly ok: true } | { readonly ok: false; readonly code: string }): string =>
  result.ok ? 'ok' : result.code;

beforeAll(() => {
  repo = mkdtempSync(join(tmpdir(), 'ccsu-repo-'));
  run('init', '-q', '-b', 'main');
  commit('base', {
    'server/core/db/migrations/0001_init.sql': 'create table a (id text primary key);\n',
    'server/features/runs/migrations/0001_runs.sql': 'create table runs (id text primary key);\n',
    'README.md': 'base\n',
  });
  commit('code-only', { 'server/app.ts': 'export const x = 1;\n' });
  commit('additive', {
    'server/features/zeta/migrations/0001_zeta.sql': 'create table zeta (id text);\n',
    'server/features/alpha/migrations/0001_alpha.sql': 'alter table runs add column note text;\n',
    'server/core/db/migrations/0002_more.sql': 'create index a_id on a (id);\n',
  });
  commit('rebuild', {
    // The table-rebuild pattern, and a file whose last statement has no semicolon.
    'server/features/runs/migrations/0002_rebuild.sql':
      'create table runs_new (id text primary key, n integer not null default 0);\ninsert into runs_new select id, 0 from runs;\ndrop table runs;\nalter table runs_new rename to runs',
  });
  run('checkout', '-q', '-b', 'side', commits['additive'] ?? '');
  commit('side', { 'server/side.ts': 'side\n' });
  run('checkout', '-q', 'main');
});

describe('the self-deploy plan (from git)', () => {
  it('lists the new commits and the new migrations, in plan order, and classifies them', async () => {
    const result = plan(
      await deriveSelfPlan(git, { repo, branch: 'main', from: id('base'), to: commits['additive'] ?? '' }),
    );
    expect(result.from).toEqual({ build: id('base'), commit: commits['base'] });
    expect(result.version).toBe(id('additive'));
    expect(result.commits.total).toBe(2);
    expect(result.commits.listed.map((c) => c.subject)).toEqual([
      'additive: a subject with "quotes" and <b>markup</b>',
      'code-only: a subject with "quotes" and <b>markup</b>',
    ]);
    expect(result.migrations.map((m) => `${m.module}/${m.name}`)).toEqual([
      'core/0002_more',
      'alpha/0001_alpha',
      'zeta/0001_zeta',
    ]);
    expect(result.plan.schemaSql?.startsWith('-- core/0002_more\ncreate index a_id on a (id);\n;\n')).toBe(true);
    expect(result.classification.reversible).toBe(true);
  });

  it('a code-only commit has an empty plan', async () => {
    const result = plan(await deriveSelfPlan(git, { repo, branch: 'main', from: id('base'), to: id('code-only') }));
    expect(result.plan).toEqual({});
    expect(result.migrations).toEqual([]);
    expect(result.classification.reversible).toBe(true);
  });

  it('a table rebuild cannot be undone, and a file with no final semicolon never runs on into the next', async () => {
    const result = plan(await deriveSelfPlan(git, { repo, branch: 'main', from: id('additive'), to: 'main' }));
    expect(result.version).toBe(id('rebuild'));
    expect(result.classification.reversible).toBe(false);
    expect(result.classification.reasons.map((r) => r.kind).sort()).toEqual([
      'destructive',
      'destructive',
      'writes-data',
    ]);
    // The control: joined without the closing line, a create running on into a drop reads as one additive statement.
    const joined = classifyDeploy({ schemaSql: 'create table x (id text)\ndrop table y;' });
    expect(joined.reversible).toBe(true);
    const closed = planSql([
      { module: 'core', name: '0001_a', path: 'a', sql: 'create table x (id text)' },
      { module: 'core', name: '0002_b', path: 'b', sql: 'drop table y;' },
    ]);
    expect(classifyDeploy({ schemaSql: closed }).reversible).toBe(false);
  });

  it('refuses what is not a forward deploy of the branch', async () => {
    const at = (from: string | null, to: string) => deriveSelfPlan(git, { repo, branch: 'main', from, to });
    expect(code(await at(null, 'main'))).toBe('self_from_unknown');
    expect(code(await at('chat-a5345be3', 'main'))).toBe('self_from_unknown');
    expect(code(await at('cc-000000000000', 'main'))).toBe('self_from_unknown');
    expect(code(await at(id('base'), 'no-such-branch'))).toBe('self_unknown_version');
    expect(code(await at(id('base'), '--output=/tmp/x'))).toBe('self_unknown_version');
    expect(code(await at(id('base'), id('base')))).toBe('self_same_build');
    expect(code(await at(id('base'), 'side'))).toBe('self_not_on_main');
    expect(code(await at(id('additive'), id('base')))).toBe('self_not_newer');
  });

  it('refuses a migration the running build has that was changed, deleted or is misnamed', async () => {
    run('checkout', '-q', '-b', 'edits', 'main');
    commit('edited', { 'server/core/db/migrations/0001_init.sql': 'create table a (id text primary key, b text);\n' });
    expect(code(await deriveSelfPlan(git, { repo, branch: 'edits', from: id('rebuild'), to: 'edits' }))).toBe(
      'self_migration_edited',
    );
    run('checkout', '-q', '-B', 'deletes', 'main');
    run('rm', '-q', 'server/features/runs/migrations/0001_runs.sql');
    run('commit', '-q', '-m', 'deleted');
    expect(code(await deriveSelfPlan(git, { repo, branch: 'deletes', from: id('rebuild'), to: 'deletes' }))).toBe(
      'self_migration_edited',
    );
    run('checkout', '-q', '-B', 'misnamed', 'main');
    commit('misnamed', { 'server/features/runs/migrations/3_Bad-Name.sql': 'create table q (id text);\n' });
    expect(code(await deriveSelfPlan(git, { repo, branch: 'misnamed', from: id('rebuild'), to: 'misnamed' }))).toBe(
      'self_migration_invalid',
    );
    run('checkout', '-q', 'main');
  });
});

describe('refs named like a commit', () => {
  const dwim = (name: string): string => run('rev-parse', '--verify', `${name}^{commit}`);
  /** The plan with the ref check switched off (for-each-ref answers nothing): what resolution alone does. */
  const blind: typeof git = {
    run: (r, args) => (args[0] === 'for-each-ref' ? Promise.resolve({ code: 0, stdout: '' }) : git.run(r, args)),
  };

  it("a branch named after the running build's 12 hex digits is refused, and never moves `from`", async () => {
    const short = (commits['base'] ?? '').slice(0, 12);
    run('branch', short, commits['additive'] ?? '');
    try {
      // The attack works on git's own lookup: the 12-hex name is read as the branch (a later commit).
      expect(dwim(short)).toBe(commits['additive']);
      const result = await deriveSelfPlan(git, { repo, branch: 'main', from: id('base'), to: 'main' });
      expect(code(result)).toBe('self_ref_shadows');
      // With the ref check off, resolution itself still finds the real running build, so its migrations show.
      const resolved = plan(await deriveSelfPlan(blind, { repo, branch: 'main', from: id('base'), to: 'main' }));
      expect(resolved.from.commit).toBe(commits['base']);
      expect(resolved.migrations.map((m) => m.name)).toContain('0002_more');
    } finally {
      run('branch', '-D', short);
    }
  });

  it('a full 40-hex ref (git checkout prefers it) and a hex-prefix tag are refused', async () => {
    const full = commits['rebuild'] ?? '';
    run('branch', full, commits['base'] ?? '');
    try {
      expect(code(await deriveSelfPlan(git, { repo, branch: 'main', from: id('additive'), to: full }))).toBe(
        'self_ref_shadows',
      );
    } finally {
      run('branch', '-D', full);
    }
    run('tag', full.slice(0, 8), commits['base'] ?? '');
    try {
      expect(code(await deriveSelfPlan(git, { repo, branch: 'main', from: id('additive'), to: 'main' }))).toBe(
        'self_ref_shadows',
      );
    } finally {
      run('tag', '-d', full.slice(0, 8));
    }
  });

  it('a tag named like the branch never stands in for the branch', async () => {
    run('tag', 'main', commits['base'] ?? '');
    try {
      expect(dwim('main')).toBe(commits['base']); // the control: git's own lookup takes the tag
      const result = plan(await deriveSelfPlan(git, { repo, branch: 'main', from: id('additive'), to: 'main' }));
      expect(result.to.commit).toBe(commits['rebuild']);
    } finally {
      run('tag', '-d', 'main');
    }
  });
});

describe("the runner's plan-check", () => {
  const file = (over: Partial<PlanFile>): PlanFile => ({
    targetId: 'cuckcode',
    jobId: '00000000-0000-4000-8000-000000000000',
    version: id('rebuild'),
    servedVersion: id('additive'),
    self: { from: commits['additive'] ?? '', to: commits['rebuild'] ?? '' },
    plan: {},
    ...over,
  });

  it('passes exactly the derived plan, and refuses one that hides, adds or changes anything', async () => {
    const derived = plan(await deriveSelfPlan(git, { repo, branch: 'main', from: id('additive'), to: 'main' }));
    const check = (f: PlanFile) => checkSelfPlan(git, { repo, branch: 'main', file: f });
    expect(code(await check(file({ plan: derived.plan })))).toBe('ok');
    expect(code(await check(file({ plan: {} })))).toBe('self_plan_differs');
    expect(code(await check(file({ plan: { schemaSql: 'create table harmless (id text);' } })))).toBe(
      'self_plan_differs',
    );
    expect(code(await check(file({ plan: { ...derived.plan, postPush: [{ name: 'x', writesData: false }] } })))).toBe(
      'self_plan_differs',
    );
    expect(code(await check(file({ plan: derived.plan, servedVersion: null })))).toBe('self_from_unknown');
    expect(code(await check(file({ plan: derived.plan, version: 'main' })))).toBe('self_unknown_version');
    expect(
      code(
        await check(
          file({
            version: buildIdOf(commits['side'] ?? ''),
            self: { from: commits['additive'] ?? '', to: commits['side'] ?? '' },
          }),
        ),
      ),
    ).toBe('self_not_on_main');
  });

  it('needs the full commits, each the one its build id names', async () => {
    const derived = plan(await deriveSelfPlan(git, { repo, branch: 'main', from: id('additive'), to: 'main' }));
    const check = (f: PlanFile) => checkSelfPlan(git, { repo, branch: 'main', file: f });
    expect(code(await check(file({ plan: derived.plan, self: null })))).toBe('self_commit_mismatch');
    const wrongTo = { from: commits['additive'] ?? '', to: commits['code-only'] ?? '' };
    expect(code(await check(file({ plan: derived.plan, self: wrongTo })))).toBe('self_commit_mismatch');
    const wrongFrom = { from: commits['base'] ?? '', to: commits['rebuild'] ?? '' };
    expect(code(await check(file({ plan: derived.plan, self: wrongFrom })))).toBe('self_commit_mismatch');
  });

  it('reads its plan file strictly', () => {
    const good = file({ plan: { schemaSql: 'x' } });
    expect(parsePlanFile(JSON.parse(JSON.stringify(good)))).toEqual(good);
    expect(() => parsePlanFile({ ...good, extra: 1 })).toThrow(/extra/);
    expect(() => parsePlanFile({ ...good, plan: { commands: ['rm -rf /'] } })).toThrow();
  });
});
