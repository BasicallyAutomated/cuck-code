/**
 * Safety scans' service (A4b.8): the policy, the record of every scan, and the two gates the scans run through.
 *
 *   importSafetyCheck   the import job (server/features/imports/runner.ts) scans what it is about to copy; a blocking
 *                       verdict refuses that project (`safety_blocked`), a warning is recorded and the import goes on;
 *                       a block by licences alone (`licenceOnlyBlock`) may be imported anyway by its starter
 *   policyForProject    what the three gates scan under: the organisation's policy (`policyFor`; none: the default)
 *                       with the project's own licence actions over it (its settings' `licences`, 2026-11-30)
 *   commitSafetyCheck   the git service (server/features/git, `safety` option) scans the lockfiles a commit changes, after
 *                       its own secret scan (which refuses any secret, whatever the policy); a blocking verdict refuses
 *                       the commit and leaves the index as it was
 *   scanProjectNow      a manager's manual scan of a project's working copy
 *   safetyPage / setPolicy   Admin › Governance › Safety (`org.manage`)
 *
 * Every scan is recorded (system handle, organisation named), with the advisory database's import time beside it.
 */
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type { Kysely } from 'kysely';
import { SAFETY_LICENCE_CLASSES } from '../../../src/api/contract/index.ts';
import type {
  LicenceClass,
  SafetyPolicy,
  SafetyScan,
  SafetyScansPage,
  SafetyTrigger,
} from '../../../src/api/contract/index.ts';
import { requirePermission, type Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { systemFor } from '../../core/db/portable.ts';
import { notFound, validation } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import { MANAGE_PERMISSION } from '../accounts/context.ts';
import { folderOfPlace } from '../project-folders/folder.ts';
import { cleanLicences } from '../code/projects-service.ts';
import { DEFAULT_POLICY, policyFrom, withProjectLicences } from './policy.ts';
import { safetyDb, type SafetyTables } from './repo.ts';
import { SCAN_RULES, scanLockfiles, scanTree, verdictOf, type ScanResult, type ScanRules } from './scan.ts';

type ScanRow = SafetyTables['safety_scans'];

const toScan = (row: ScanRow): SafetyScan => ({
  id: row.id,
  projectId: row.project_id,
  trigger: row.trigger,
  verdict: row.verdict,
  findings: row.findings as SafetyScan['findings'],
  filesScanned: row.files_scanned,
  packagesScanned: row.packages_scanned,
  advisoryDbAt: row.advisory_db_at?.toISOString() ?? null,
  at: row.created_at.toISOString(),
});

export async function policyFor(db: Kysely<CoreTables>, orgId: string | null): Promise<SafetyPolicy> {
  if (orgId === null) return DEFAULT_POLICY;
  const row = await safetyDb(db)
    .selectFrom('safety_policies')
    .select('policy')
    .where('org_id', '=', orgId)
    .executeTakeFirst();
  return row === undefined ? DEFAULT_POLICY : policyFrom(row.policy);
}

async function projectRow(db: Kysely<CoreTables>, projectId: string) {
  return safetyDb(db).selectFrom('code_projects').selectAll().where('id', '=', projectId).executeTakeFirst();
}

/**
 * The policy one project's scans run under: its organisation's (or the default), with the project's own licence
 * actions over it (`settings.licences`, 2026-11-30). A project that is gone runs the default.
 */
export async function policyForProject(
  db: Kysely<CoreTables>,
  project: { readonly org_id: string | null; readonly settings: unknown } | undefined,
): Promise<SafetyPolicy> {
  const base = await policyFor(db, project?.org_id ?? null);
  if (project === undefined) return base;
  const settings: unknown = typeof project.settings === 'string' ? JSON.parse(project.settings) : project.settings;
  const own =
    settings !== null && typeof settings === 'object' ? (settings as Record<string, unknown>)['licences'] : null;
  return withProjectLicences(base, cleanLicences(own));
}

export async function recordScan(
  db: Kysely<CoreTables>,
  project: { readonly id: string; readonly orgId: string | null },
  trigger: SafetyTrigger,
  result: ScanResult,
  userId: string | null,
  now: Date,
): Promise<SafetyScan> {
  const row: ScanRow = {
    id: randomUUID(),
    org_id: project.orgId,
    project_id: project.id,
    trigger,
    verdict: result.verdict,
    findings: JSON.stringify(result.findings),
    files_scanned: result.filesScanned,
    packages_scanned: result.packagesScanned,
    advisory_db_at: result.advisoryDbAt,
    created_by: userId,
    created_at: now,
  };
  await safetyDb(db).insertInto('safety_scans').values(row).execute();
  return toScan({ ...row, findings: result.findings });
}

/** One line naming what blocked (the refusal's message). */
export function blockedMessage(scan: SafetyScan): string {
  const where = scan.findings
    .filter((finding) => finding.action === 'block')
    .slice(0, 5)
    .map((finding) =>
      finding.kind === 'secret'
        ? `${finding.file}${finding.line > 0 ? `:${String(finding.line)}` : ''} (${finding.rule})`
        : finding.kind === 'advisory'
          ? `${finding.packageName}@${finding.version} (${finding.advisoryId}, ${finding.severity})`
          : `${finding.packageName} (${finding.licence ?? 'no licence'}, ${finding.licenceClass})`,
    );
  return `The safety scan blocked this under the safety policy (the organisation's, with the project's own licence settings): ${where.join(', ')}.`;
}

/**
 * The licence classes that blocked `scan`, when nothing but licences blocked it (the import then offers "Import anyway
 * for this project", 2026-11-30); null when it did not block, or a secret or an advisory blocked it too.
 */
export function licenceOnlyBlock(scan: Pick<SafetyScan, 'verdict' | 'findings'>): readonly LicenceClass[] | null {
  if (scan.verdict !== 'block') return null;
  const blocking = scan.findings.filter((finding) => finding.action === 'block');
  if (blocking.length === 0) return null;
  const classes = new Set<LicenceClass>();
  for (const finding of blocking) {
    if (finding.kind !== 'licence') return null;
    classes.add(finding.licenceClass);
  }
  return SAFETY_LICENCE_CLASSES.filter((each) => classes.has(each));
}

/** The import's scan of the files it will copy (relative to `root`). Recorded; the caller refuses on `block`. */
export async function importSafetyCheck(
  services: AppServices,
  projectId: string,
  root: string,
  files: readonly string[],
  userId: string | null,
  rules: ScanRules = SCAN_RULES,
): Promise<SafetyScan> {
  const project = await projectRow(services.db, projectId);
  const orgId = project?.org_id ?? null;
  const result = await scanTree(services.db, root, await policyForProject(services.db, project), rules, files);
  return recordScan(services.db, { id: projectId, orgId }, 'import', result, userId, services.now());
}

export interface CommitSafetyInput {
  /** The worktree the commit is made in. */
  readonly cwd: string;
  /** Every path the commit changes (relative). */
  readonly changedPaths: readonly string[];
}

/** The git service's `safety` option for a project: null when the commit may go on, else why it may not. */
export function commitSafetyCheck(
  services: AppServices,
  projectId: string,
  userId: string | null,
  rules: ScanRules = SCAN_RULES,
): (input: CommitSafetyInput) => Promise<string | null> {
  return async ({ cwd, changedPaths }) => {
    const project = await projectRow(services.db, projectId);
    const orgId = project?.org_id ?? null;
    const policy = await policyForProject(services.db, project);
    const locks = await scanLockfiles(services.db, cwd, changedPaths, policy, rules);
    if (locks.packages === 0) return null;
    const result: ScanResult = {
      verdict: verdictOf(locks.findings, rules),
      findings: locks.findings,
      filesScanned: changedPaths.length,
      packagesScanned: locks.packages,
      advisoryDbAt: locks.advisoryDbAt,
    };
    const scan = await recordScan(services.db, { id: projectId, orgId }, 'commit', result, userId, services.now());
    return scan.verdict === 'block' ? blockedMessage(scan) : null;
  };
}

function managedOrg(principal: Principal): string {
  requirePermission(principal, MANAGE_PERMISSION);
  if (principal.org === null) throw validation('Pick an organisation first.');
  return principal.org.id;
}

export async function safetyPage(db: Kysely<CoreTables>, principal: Principal): Promise<SafetyScansPage> {
  const orgId = managedOrg(principal);
  const s = safetyDb(db);
  const rows = await s
    .selectFrom('safety_scans')
    .selectAll()
    .where('org_id', '=', orgId)
    .orderBy('created_at', 'desc')
    .orderBy('id', 'desc')
    .limit(50)
    .execute();
  const meta = await s.selectFrom('safety_advisory_db').select('imported_at').where('id', '=', 1).executeTakeFirst();
  return {
    policy: await policyFor(db, orgId),
    scans: rows.map(toScan),
    advisoryDbAt: meta?.imported_at.toISOString() ?? null,
  };
}

export async function setPolicy(
  db: Kysely<CoreTables>,
  principal: Principal,
  policy: SafetyPolicy,
  now: Date,
): Promise<SafetyScansPage> {
  const orgId = managedOrg(principal);
  await safetyDb(db)
    .insertInto('safety_policies')
    .values({ org_id: orgId, policy: JSON.stringify(policy), set_by: principal.userId, set_at: now })
    .onConflict((oc) =>
      oc.column('org_id').doUpdateSet({ policy: JSON.stringify(policy), set_by: principal.userId, set_at: now }),
    )
    .execute();
  return safetyPage(db, principal);
}

/**
 * A manager's scan of a project's working copy now. `request` is the request's handle: the scan reads and records on
 * the system handle (`systemFor`: on SQLite the request's own transaction, which holds the one connection).
 */
export async function scanProjectNow(
  services: AppServices,
  principal: Principal,
  projectId: string,
  request: Kysely<CoreTables> = services.db,
): Promise<SafetyScan> {
  const orgId = managedOrg(principal);
  const db = systemFor(services.db, request);
  const project = await projectRow(db, projectId);
  if (project?.org_id !== orgId) throw notFound('That project');
  const place = { id: project.id, scope: project.scope, orgId: project.org_id, ownerId: project.owner_id };
  const dir = await folderOfPlace(services, db, place);
  const result = await scanTree(db, path.resolve(dir), await policyForProject(db, project));
  return recordScan(db, { id: projectId, orgId }, 'manual', result, principal.userId, services.now());
}
