/**
 * The plan of this app's own deployment (ledger D.7; self-update PLAN § 1.2), derived from the CODE, never from the
 * agent: between the build the app runs (`from`) and the commit a person is asked to deploy (`to`), in the canonical
 * repo, on its main branch.
 *
 * There is ONE derivation: deploy-runner/src/self-plan.ts. The runner's plan-check pre-gate re-derives the plan with it
 * from its own mirror of the repo and refuses a job whose plan is not byte for byte the one this side sent, so the app
 * must never derive it any other way. This file only adapts it to the app: the app's git port (./self-plan-git.ts: a
 * clean environment, the repo trusted with `safe.directory`), and the shape the card and the desk read.
 *
 *   to          a commit by its hex or build id (an OBJECT, never a ref named like it), or the branch's tip; on the
 *               branch, descending from `from`, and not `from` itself
 *   commits     the first 50 between the builds (subjects as data) and the total
 *   migrations  the ADDED migration files (nested feature folders included), in plan order; an edited, deleted or
 *               renamed one is refused, because the new engine would refuse to boot on it
 *   outside     a change to a schema the code makes at boot (SCHEMA_IN_CODE) is a named data migration: not reversible
 *   version     `cc-<to, 12 hex>`: the runner's image tag and the build id its version check must read
 */
import {
  deriveSelfPlan as deriveShared,
  BUILD_ID,
  buildIdOf,
  OUTSIDE_PREFIX,
  SCHEMA_IN_CODE,
  type GitPort as SharedGitPort,
  type SelfPlanRefusalCode as SharedRefusalCode,
} from '../../../deploy-runner/src/self-plan.ts';

export { BUILD_ID, buildIdOf, OUTSIDE_PREFIX, SCHEMA_IN_CODE };

/** Runs `git <args>` (argv only, never a shell). `ok` false on a non-zero exit; `code` is git's exit code. */
export interface GitPort {
  git(args: readonly string[]): Promise<{ readonly ok: boolean; readonly stdout: string; readonly code?: number }>;
}

export interface SelfPlanOptions {
  /** The canonical repo's path (as this side sees it). */
  readonly repo: string;
  /** The branch every deployable commit must be on (`main`). */
  readonly branch: string;
  /** The build the app runs: `cc-<12 hex>`, or null when the build has no id (a hand build before self-update). */
  readonly from: string | null;
  /** What the person is asked to deploy: a commit, or the branch's name for its tip. */
  readonly to: string;
}

export interface SelfPlanCommit {
  readonly sha: string;
  /** The commit's subject, as written (data, never markup). */
  readonly subject: string;
}

export interface SelfPlanMigration {
  /** `core`, or the feature's folder (`approvals`, `memory/documents`). */
  readonly module: string;
  /** The file's name (`0003_more.sql`). */
  readonly file: string;
}

/** An added migration and its text at `to`. */
export interface SelfPlanAddedMigration extends SelfPlanMigration {
  readonly sql: string;
}

export interface SelfPlan {
  readonly kind: 'plan';
  /** The build id the app runs and the one it deploys (`cc-<12 hex>`). */
  readonly from: string;
  readonly to: string;
  readonly fromCommit: string;
  readonly toCommit: string;
  /** The runner tag: the same as `to`. */
  readonly version: string;
  readonly commits: readonly SelfPlanCommit[];
  readonly commitCount: number;
  readonly migrations: readonly SelfPlanAddedMigration[];
  /** Every added migration's text as the runner checks it; empty when none (then `schemaSql` is absent). */
  readonly schemaSql: string;
  /** Files of SCHEMA_IN_CODE the commits change (a schema the code makes at boot): each makes the plan not reversible. */
  readonly schemaOutsideMigrations: readonly string[];
}

export type SelfPlanRefusalCode = SharedRefusalCode;

export interface SelfPlanRefusal {
  readonly kind: 'refused';
  readonly code: SelfPlanRefusalCode;
  readonly message: string;
}

/** The app's port as the shared derivation's: the repo named with `-C` and trusted with `safe.directory`. */
function sharedPort(git: GitPort): SharedGitPort {
  return {
    run: async (repo, args) => {
      const answer = await git.git(['-c', `safe.directory=${repo}`, '-C', repo, ...args]);
      return { code: answer.code ?? (answer.ok ? 0 : 128), stdout: answer.stdout };
    },
  };
}

export async function deriveSelfPlan(git: GitPort, options: SelfPlanOptions): Promise<SelfPlan | SelfPlanRefusal> {
  const derived = await deriveShared(sharedPort(git), options);
  if (!derived.ok) return { kind: 'refused', code: derived.code, message: derived.message };
  return {
    kind: 'plan',
    from: derived.from.build,
    to: derived.to.build,
    fromCommit: derived.from.commit,
    toCommit: derived.to.commit,
    version: derived.version,
    commits: derived.commits.listed,
    commitCount: derived.commits.total,
    migrations: derived.migrations.map((m) => ({ module: m.module, file: `${m.name}.sql`, sql: m.sql })),
    schemaSql: derived.plan.schemaSql ?? '',
    schemaOutsideMigrations: derived.schemaOutsideMigrations,
  };
}

/**
 * The plan as the runner gets it: exactly the shared derivation's (the plan-check compares it byte for byte), the
 * added migrations' SQL and every schema changed outside them as a named data migration (not reversible: a snapshot).
 */
export function deployPlanOf(plan: SelfPlan): { readonly schemaSql?: string; readonly dataMigrations?: string[] } {
  return {
    ...(plan.schemaSql === '' ? {} : { schemaSql: plan.schemaSql }),
    ...(plan.schemaOutsideMigrations.length === 0
      ? {}
      : { dataMigrations: plan.schemaOutsideMigrations.map((path) => `${OUTSIDE_PREFIX}${path}`) }),
  };
}

/** Two plans are the same deploy: the plan check's comparison (the runner refuses a job whose plan differs). */
export function samePlan(a: SelfPlan, b: SelfPlan): boolean {
  return (
    a.fromCommit === b.fromCommit &&
    a.toCommit === b.toCommit &&
    a.schemaSql === b.schemaSql &&
    a.schemaOutsideMigrations.join('\n') === b.schemaOutsideMigrations.join('\n') &&
    a.migrations.length === b.migrations.length &&
    a.migrations.every(
      (m, i) => `${m.module}/${m.file}` === `${b.migrations[i]?.module ?? ''}/${b.migrations[i]?.file ?? ''}`,
    )
  );
}
