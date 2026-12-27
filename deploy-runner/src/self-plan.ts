/**
 * What deploying the app ITSELF changes, derived from the code and never taken from whoever asks (docs/deploy-runner.md
 * § Updating the app itself). The app's own deployment is a commit of its canonical repository: the build it runs
 * now (`cc-<12 hex>`, baked into the image) and the commit asked for. Between the two, git says which migrations are
 * new; those, and nothing else, are the deploy's plan, classified like any other (classify.ts).
 *
 * Both ends run this: the app, to show the person the card, and the runner's `plan-check` pre-gate, which re-derives
 * the plan from ITS checkout and refuses a request whose plan differs. So a card whose plan was forged inside the
 * app cannot pass a migration off as absent.
 *
 * Refusals (`code`):
 *   self_from_unknown      the running build has no build id, or its commit is not in the repository
 *   self_unknown_version   the asked-for version names no commit
 *   self_same_build        the asked-for commit is the one running
 *   self_not_on_main       the asked-for commit is not on the branch (only the branch's commits ship)
 *   self_not_newer         the asked-for commit does not descend from the running one (going back is a rollback)
 *   self_migration_edited  a migration the running build has was changed, renamed or deleted (the new build would
 *                          refuse to start)
 *   self_migration_invalid a new migration's file name is not NNNN_lower_snake.sql (the new build would refuse to start)
 *   self_ref_shadows       a ref (a branch, a tag) is named like a hex prefix of either end, so git commands that
 *                          prefer a ref over an object name (checkout, a build's own lookup) would mean another commit
 *   self_commit_mismatch   a full commit carried with the request is not the build id it goes with
 *   self_git_failed        git itself failed
 *
 * Commits are resolved without git's ref lookup ("DWIM"), which prefers a ref over a short object name: a branch named
 * after the running build's 12 hex digits would otherwise turn `from` into a later commit and hide its migrations.
 * A full 40-hex name is taken as the object, a build id or a shorter hex prefix through `--disambiguate` (objects
 * only, exactly one commit), and the branch always as `refs/heads/<branch>`.
 *
 * Pure apart from the git port: no file system, no process, so the app and the runner share it as it is.
 */
import { classifyDeploy, type Classification, type DeployPlan } from './classify.ts';

/** Runs git in `repo` with `args` (an argv, never a shell); the real port is self-plan-git.ts. */
export interface GitPort {
  run(repo: string, args: readonly string[]): Promise<{ readonly code: number; readonly stdout: string }>;
}

/** The app's build id: `cc-` and the first 12 hex digits of its commit. */
export const BUILD_ID = /^cc-([0-9a-f]{12})$/;
export const buildIdOf = (commit: string): string => `cc-${commit.slice(0, 12)}`;

/** How many commit subjects a plan lists (the rest are counted). */
export const COMMITS_LISTED = 50;

const REF = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,99}$/;
export const SHA = /^[0-9a-f]{40}$/;
const HEX_PREFIX = /^[0-9a-f]{4,39}$/;
const CORE_MIGRATION = /^server\/core\/db\/migrations\/([^/]+)\.sql$/;
/** A feature's migrations, nested folders included (`server/features/memory/documents/migrations/…`). */
const FEATURE_MIGRATION = /^server\/features\/(.+)\/migrations\/([^/]+)\.sql$/;
/** The engine's own rule for a migration's file name (server/core/db/migrate.ts). */
const MIGRATION_NAME = /^\d{4}_[a-z0-9_]+$/;

/**
 * The SQLite schemas the app makes or changes IN CODE at boot, outside the migration files: a change to one is a
 * schema change the migrations do not show, so it is never reversible by an image swap (the new version applies it
 * before its health gate). The app's self-plan-rules.test.ts scans the repo and fails when a new one is not listed.
 */
export const SCHEMA_IN_CODE: readonly string[] = [
  'packages/agent-runtime/src/journal/sqlite.ts',
  'packages/cli/src/local/migrate.ts',
  'packages/cli/src/local/store.ts',
  'packages/memory/src/store/sqlite-store.ts',
  'server/core/db/migrate.ts',
  'server/features/engine/local.ts',
  'server/features/imports/local-schema.ts',
  // The knowledge eval's vector cache (a file under the eval's --out, not the app's data): listed so a change to it is
  // still named in a plan, on the safe side.
  'server/features/knowledge-bases/eval/vector-cache.ts',
];

/** How a schema changed outside the migrations is named in the plan's data migrations (each is not reversible). */
export const OUTSIDE_PREFIX = 'schema changed outside the migrations: ';

export interface SelfMigration {
  /** `core`, or the feature folder the file is in. */
  readonly module: string;
  /** The file name without `.sql`. */
  readonly name: string;
  readonly path: string;
  readonly sql: string;
}

export interface SelfPlan {
  readonly ok: true;
  readonly from: { readonly build: string; readonly commit: string };
  readonly to: { readonly build: string; readonly commit: string };
  /** The runner's version tag for `to`: its build id. */
  readonly version: string;
  readonly commits: {
    readonly listed: readonly { readonly sha: string; readonly subject: string }[];
    readonly total: number;
  };
  /** The new migrations in plan order: core first, then the feature folders by name, each folder's files by name. */
  readonly migrations: readonly SelfMigration[];
  /** Files of SCHEMA_IN_CODE the commits change, sorted: each is a named data migration in the plan (a snapshot). */
  readonly schemaOutsideMigrations: readonly string[];
  /** What the runner is sent: the new migrations' text, the schemas changed outside them, never a post-push step. */
  readonly plan: DeployPlan;
  readonly classification: Classification;
}

export type SelfPlanRefusalCode =
  | 'self_from_unknown'
  | 'self_unknown_version'
  | 'self_same_build'
  | 'self_not_on_main'
  | 'self_not_newer'
  | 'self_migration_edited'
  | 'self_migration_invalid'
  | 'self_ref_shadows'
  | 'self_commit_mismatch'
  | 'self_git_failed';

export interface SelfPlanRefusal {
  readonly ok: false;
  readonly code: SelfPlanRefusalCode;
  readonly message: string;
}

export interface SelfPlanOptions {
  readonly repo: string;
  readonly branch: string;
  /** The running build's id (`cc-<12 hex>`), or null when the running build has none. */
  readonly from: string | null;
  /** The running build's full commit when it is known (the request carries it); must be `from`'s. */
  readonly fromCommit?: string;
  /** A full commit, a build id, a hex prefix, or a branch name (always `refs/heads/<name>`). */
  readonly to: string;
}

const refuse = (code: SelfPlanRefusalCode, message: string): SelfPlanRefusal => ({ ok: false, code, message });

class GitFailed extends Error {}

/** A migration file's place in the plan, or null when the path is not a migration. */
export function migrationOf(path: string): { readonly module: string; readonly name: string } | null {
  const core = CORE_MIGRATION.exec(path);
  if (core !== null) return { module: 'core', name: core[1] ?? '' };
  const feature = FEATURE_MIGRATION.exec(path);
  if (feature !== null) return { module: feature[1] ?? '', name: feature[2] ?? '' };
  return null;
}

/** Plan order: core first, then the feature folders by name, each folder's files by name. */
export function planOrder(a: { module: string; name: string }, b: { module: string; name: string }): number {
  if (a.module !== b.module) {
    if (a.module === 'core') return -1;
    if (b.module === 'core') return 1;
    return a.module < b.module ? -1 : 1;
  }
  return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
}

/**
 * The plan's SQL: each file under a `-- <module>/<name>` line, each closed with its own `;` line, so a file whose last
 * statement has no semicolon can never run on into the next file's first one (and be classified as part of it).
 */
export function planSql(migrations: readonly SelfMigration[]): string {
  return migrations.map((m) => `-- ${m.module}/${m.name}\n${m.sql.trimEnd()}\n;\n`).join('\n');
}

async function git(port: GitPort, repo: string, args: readonly string[]): Promise<string> {
  const result = await port.run(repo, args);
  if (result.code !== 0) throw new GitFailed(`git ${args.slice(0, 2).join(' ')} exited ${String(result.code)}`);
  return result.stdout;
}

class Ambiguous extends Error {}

/** A full object name, taken as the object (git never reads a 40-hex name as a ref), when it is a commit. */
async function exactCommit(port: GitPort, repo: string, sha: string): Promise<string | null> {
  const result = await port.run(repo, ['rev-parse', '--verify', '--quiet', '--end-of-options', `${sha}^{commit}`]);
  return result.code === 0 && result.stdout.trim() === sha ? sha : null;
}

/** The one commit whose name starts with `prefix`, looked up among objects only (never a ref). */
async function prefixCommit(port: GitPort, repo: string, prefix: string): Promise<string | null> {
  const listed = await port.run(repo, ['rev-parse', `--disambiguate=${prefix}`]);
  if (listed.code !== 0) return null;
  const commits: string[] = [];
  for (const sha of listed.stdout.split('\n').map((l) => l.trim())) {
    if (!SHA.test(sha)) continue;
    const type = await port.run(repo, ['cat-file', '-t', sha]);
    if (type.code === 0 && type.stdout.trim() === 'commit') commits.push(sha);
  }
  if (commits.length > 1) throw new Ambiguous(`${prefix} names ${String(commits.length)} commits`);
  return commits[0] ?? null;
}

/** A branch's tip, always as `refs/heads/<branch>` (a tag or another ref of the same name never stands in). */
async function branchTip(port: GitPort, repo: string, branch: string): Promise<string | null> {
  const result = await port.run(repo, [
    'rev-parse',
    '--verify',
    '--quiet',
    '--end-of-options',
    `refs/heads/${branch}^{commit}`,
  ]);
  const sha = result.stdout.trim();
  return result.code === 0 && SHA.test(sha) ? sha : null;
}

/** What `to` names: a full commit, a build id or hex prefix (objects only), or a branch. */
async function commitOf(port: GitPort, repo: string, ref: string): Promise<string | null> {
  if (SHA.test(ref)) return exactCommit(port, repo, ref);
  if (HEX_PREFIX.test(ref)) return prefixCommit(port, repo, ref);
  return branchTip(port, repo, ref);
}

/** The short names git's ref lookup would match a ref by (refs.c's rev-parse rules). */
function lookupNames(refname: string): string[] {
  const names = [refname];
  if (refname.startsWith('refs/')) names.push(refname.slice('refs/'.length));
  for (const prefix of ['refs/tags/', 'refs/heads/', 'refs/remotes/']) {
    if (refname.startsWith(prefix)) names.push(refname.slice(prefix.length));
  }
  if (refname.startsWith('refs/remotes/') && refname.endsWith('/HEAD')) {
    names.push(refname.slice('refs/remotes/'.length, -'/HEAD'.length));
  }
  return names;
}

/** A ref named like a hex prefix of one of `commits` (which a ref-preferring git command would read instead). */
async function shadowingRef(port: GitPort, repo: string, commits: readonly string[]): Promise<string | null> {
  const refs = (await git(port, repo, ['for-each-ref', '--format=%(refname)'])).split('\n').filter((l) => l !== '');
  for (const refname of refs) {
    for (const name of lookupNames(refname)) {
      if (/^[0-9a-f]{4,40}$/.test(name) && commits.some((c) => c.startsWith(name))) return refname;
    }
  }
  return null;
}

async function isAncestor(port: GitPort, repo: string, ancestor: string, of: string): Promise<boolean> {
  const result = await port.run(repo, ['merge-base', '--is-ancestor', ancestor, of]);
  if (result.code === 0) return true;
  if (result.code === 1) return false;
  throw new GitFailed(`git merge-base exited ${String(result.code)}`);
}

export async function deriveSelfPlan(port: GitPort, options: SelfPlanOptions): Promise<SelfPlan | SelfPlanRefusal> {
  const { repo, branch } = options;
  try {
    const fromId = options.from === null ? null : BUILD_ID.exec(options.from);
    if (fromId === null) {
      return refuse(
        'self_from_unknown',
        'The running build has no build id, so what a deploy changes cannot be worked out.',
      );
    }
    if (
      options.fromCommit !== undefined &&
      (!SHA.test(options.fromCommit) || buildIdOf(options.fromCommit) !== options.from)
    ) {
      return refuse(
        'self_commit_mismatch',
        `${options.fromCommit} is not the commit of the running build ${options.from ?? ''}.`,
      );
    }
    const from =
      options.fromCommit === undefined
        ? await prefixCommit(port, repo, fromId[1] ?? '')
        : await exactCommit(port, repo, options.fromCommit);
    if (from === null) {
      return refuse('self_from_unknown', `The running build ${options.from ?? ''} is not a commit of ${repo}.`);
    }
    const asked = BUILD_ID.exec(options.to)?.[1] ?? options.to;
    if (!REF.test(asked) || !REF.test(branch)) {
      return refuse('self_unknown_version', `'${options.to}' is not a commit or a branch name.`);
    }
    const to = await commitOf(port, repo, asked);
    if (to === null) return refuse('self_unknown_version', `'${options.to}' names no commit of ${repo}.`);
    if (to === from) return refuse('self_same_build', `${buildIdOf(to)} is the build running now.`);
    const shadow = await shadowingRef(port, repo, [from, to]);
    if (shadow !== null) {
      return refuse(
        'self_ref_shadows',
        `${shadow} is named like a commit of this deploy, so git could read it instead of the commit; remove it first.`,
      );
    }
    const tip = await branchTip(port, repo, branch);
    if (tip === null || !(await isAncestor(port, repo, to, tip))) {
      return refuse('self_not_on_main', `${buildIdOf(to)} is not on ${branch}: only ${branch}'s commits are deployed.`);
    }
    if (!(await isAncestor(port, repo, from, to))) {
      return refuse(
        'self_not_newer',
        `${buildIdOf(to)} does not follow the running ${buildIdOf(from)}; going back is a rollback, not a deploy.`,
      );
    }

    const range = `${from}..${to}`;
    const listed = (
      await git(port, repo, ['log', '--no-merges', `-n${String(COMMITS_LISTED)}`, '--format=%h%x09%s', range])
    )
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => {
        const tab = line.indexOf('\t');
        return { sha: line.slice(0, tab), subject: line.slice(tab + 1) };
      });
    const total = Number((await git(port, repo, ['rev-list', '--no-merges', '--count', range])).trim());

    const diff = (
      await git(port, repo, ['diff', '--no-renames', '--name-status', '-z', from, to, '--', 'server', 'packages'])
    ).split('\0');
    const added: { module: string; name: string; path: string }[] = [];
    const outside: string[] = [];
    for (let i = 0; i + 1 < diff.length; i += 2) {
      const status = diff[i] ?? '';
      const path = diff[i + 1] ?? '';
      if (SCHEMA_IN_CODE.includes(path)) {
        outside.push(path);
        continue;
      }
      const place = migrationOf(path);
      if (place === null) continue;
      if (status !== 'A') {
        return refuse(
          'self_migration_edited',
          `${path} is a migration the running build already has, and it was ${status === 'D' ? 'deleted' : 'changed'}; the new build would refuse to start.`,
        );
      }
      if (!MIGRATION_NAME.test(place.name)) {
        return refuse('self_migration_invalid', `${path}: a migration is named NNNN_lower_snake.sql.`);
      }
      added.push({ ...place, path });
    }
    added.sort(planOrder);
    const migrations: SelfMigration[] = [];
    for (const m of added) migrations.push({ ...m, sql: await git(port, repo, ['show', `${to}:${m.path}`]) });
    outside.sort();
    const plan: DeployPlan = {
      ...(migrations.length === 0 ? {} : { schemaSql: planSql(migrations) }),
      ...(outside.length === 0 ? {} : { dataMigrations: outside.map((path) => `${OUTSIDE_PREFIX}${path}`) }),
    };
    return {
      ok: true,
      from: { build: buildIdOf(from), commit: from },
      to: { build: buildIdOf(to), commit: to },
      version: buildIdOf(to),
      commits: { listed, total: Number.isInteger(total) ? total : listed.length },
      migrations,
      schemaOutsideMigrations: outside,
      plan,
      classification: classifyDeploy(plan),
    };
  } catch (error) {
    if (error instanceof GitFailed) return refuse('self_git_failed', error.message);
    if (error instanceof Ambiguous) return refuse('self_unknown_version', `${error.message}; name the full commit.`);
    throw error;
  }
}

/** What the runner's `plan-check` pre-gate is handed in `{planFile}`. */
export interface PlanFile {
  readonly targetId: string;
  readonly jobId: string;
  readonly version: string;
  /** The build the target answered when the step ran (its version check), or null. */
  readonly servedVersion: string | null;
  /** The full commits the request carries (`request.self`), or null when it carries none. */
  readonly self: { readonly from: string; readonly to: string } | null;
  readonly plan: DeployPlan;
}

/**
 * The plan-check: the request's plan must be EXACTLY the one derived from the repository between the build running
 * now and the version asked for (and that version must be a build id on the branch).
 */
export async function checkSelfPlan(
  port: GitPort,
  options: { readonly repo: string; readonly branch: string; readonly file: PlanFile },
): Promise<
  | { readonly ok: true; readonly plan: SelfPlan }
  | SelfPlanRefusal
  | { readonly ok: false; readonly code: 'self_plan_differs'; readonly message: string }
> {
  const { file } = options;
  if (!BUILD_ID.test(file.version)) {
    return refuse('self_unknown_version', `'${file.version}' is not a build id (cc-<12 hex>).`);
  }
  // The build and every step after this one use the full commit; a 12-hex id resolved again later could name another.
  if (file.self === null) {
    return refuse('self_commit_mismatch', 'The request carries no full commits (request.self); the deploy needs them.');
  }
  if (buildIdOf(file.self.to) !== file.version) {
    return refuse('self_commit_mismatch', `${file.self.to} is not the commit of ${file.version}.`);
  }
  const derived = await deriveSelfPlan(port, {
    repo: options.repo,
    branch: options.branch,
    from: file.servedVersion,
    fromCommit: file.self.from,
    to: file.self.to,
  });
  if (!derived.ok) return derived;
  const differs = (why: string) => ({ ok: false as const, code: 'self_plan_differs' as const, message: why });
  if (derived.version !== file.version || derived.to.commit !== file.self.to) {
    return differs(`${file.version} resolves to ${derived.to.commit}.`);
  }
  if ((file.plan.postPush ?? []).length > 0) {
    return differs('the app deploying itself has no post-push steps; the request names some.');
  }
  if ((file.plan.dataMigrations ?? []).join('\n') !== (derived.plan.dataMigrations ?? []).join('\n')) {
    return differs(
      `the request's schemas changed outside the migrations are not the code's (${derived.schemaOutsideMigrations.join(', ') || 'none'}).`,
    );
  }
  if ((file.plan.schemaSql ?? '') !== (derived.plan.schemaSql ?? '')) {
    return differs(
      `the request's schema change is not the one between ${derived.from.build} and ${derived.version} (${String(derived.migrations.length)} new migration(s): ${derived.migrations.map((m) => `${m.module}/${m.name}`).join(', ') || 'none'}).`,
    );
  }
  return { ok: true, plan: derived };
}
