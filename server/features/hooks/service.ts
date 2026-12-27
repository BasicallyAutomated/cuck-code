/**
 * Hooks (A5.2): a code project's hook list, its review, Claude Code imports, and the enabled hooks a session runs.
 *
 *  - a hook made here is reviewed by its maker (they typed the command) and may start on;
 *  - an IMPORTED hook (`importHooks`, Claude Code's `.claude/settings.json` `hooks` block) is off and unreviewed;
 *    `enabled: true` on it is refused until `reviewHook` names the SHA-256 of the exact command the reviewer read
 *    (and the table's own check refuses any other path);
 *  - editing the event, the matcher or the command makes the editor its reviewer of the new command;
 *  - sessions run only `enabled` hooks (`HookRules.enabled`), whatever the list shows.
 */
import { createHash, randomUUID } from 'node:crypto';
import type { Kysely } from 'kysely';
import type {
  CodeHook,
  CodeHookList,
  CodeHookPatch,
  HookEvent,
  HookRun,
  HookSpec,
  ReviewCodeHookRequest,
  SaveCodeHookRequest,
} from '../../../src/api/contract/index.ts';
import { matcherProblem } from '@cuckcode/agent-runtime/hooks';
import type { Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { conflict, forbidden, notFound, validation } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import { EXTENSION_RIGHTS, type RightsPort } from '../skills/rights.ts';
import { parseClaudeHooks } from './import.ts';
import { hooksDb, type HookRow, type HooksDb } from './repo.ts';

export const sha256Of = (text: string): string => createHash('sha256').update(text).digest('hex');

export interface HookRules {
  readonly rights: RightsPort;
  /** The hooks a session runs for one event. */
  enabled(db: HooksDb, projectId: string, event: HookEvent): Promise<readonly HookRow[]>;
}

export const HOOK_RULES: HookRules = {
  rights: EXTENSION_RIGHTS,
  enabled: (db, projectId, event) =>
    db
      .selectFrom('code_hooks')
      .selectAll()
      .where('project_id', '=', projectId)
      .where('event', '=', event)
      .where('enabled', '=', true)
      .orderBy('created_at')
      .execute(),
};

export const specOf = (row: HookRow): HookSpec => ({
  id: row.id,
  event: row.event,
  matcher: row.matcher,
  command: row.command,
  timeoutMs: row.timeout_ms,
  required: row.required,
});

async function hookView(db: HooksDb, row: HookRow): Promise<CodeHook> {
  const reviewer =
    row.reviewed_by === null
      ? undefined
      : await db.selectFrom('users').select('display_name').where('id', '=', row.reviewed_by).executeTakeFirst();
  return {
    ...specOf(row),
    enabled: row.enabled,
    source: row.source,
    importedFrom: row.imported_from,
    reviewedBy: row.reviewed_at === null ? null : (reviewer?.display_name ?? 'someone'),
    reviewedAt: row.reviewed_at?.toISOString() ?? null,
    commandSha256: row.command_sha256,
    updatedAt: row.updated_at.toISOString(),
  };
}

const runView = (row: Awaited<ReturnType<typeof recentRuns>>[number]): HookRun => ({
  hookId: row.hook_id ?? '00000000-0000-0000-0000-000000000000',
  event: row.event,
  sessionId: row.session_id,
  verdict: { decision: row.decision, reason: row.reason, context: null },
  outcome: row.outcome,
  durationMs: row.duration_ms,
  at: row.ran_at.toISOString(),
});

const recentRuns = (db: HooksDb, projectId: string) =>
  db
    .selectFrom('code_hook_runs')
    .selectAll()
    .where('project_id', '=', projectId)
    .orderBy('ran_at', 'desc')
    .limit(20)
    .execute();

interface Ctx {
  readonly base: Kysely<CoreTables>;
  readonly services: AppServices;
  readonly principal: Principal;
  readonly projectId: string;
  readonly rules?: HookRules;
}

async function manageable(ctx: Ctx) {
  const rights = await (ctx.rules ?? HOOK_RULES).rights.of(ctx.base, ctx.services, ctx.principal, ctx.projectId);
  return rights;
}

async function requireManage(ctx: Ctx) {
  const rights = await manageable(ctx);
  if (!rights.manageProject) throw forbidden('Only someone who manages the project changes its hooks.');
  return rights;
}

async function hookIn(db: HooksDb, projectId: string, hookId: string): Promise<HookRow> {
  const row = await db
    .selectFrom('code_hooks')
    .selectAll()
    .where('id', '=', hookId)
    .where('project_id', '=', projectId)
    .executeTakeFirst();
  if (row === undefined) throw notFound('The hook');
  return row;
}

function checkMatcher(matcher: string | null): void {
  const problem = matcherProblem(matcher);
  if (problem !== null) throw validation(`The matcher cannot be used: ${problem}.`);
}

export async function listHooks(ctx: Ctx): Promise<CodeHookList> {
  const rights = await manageable(ctx);
  const db = hooksDb(ctx.base);
  const rows = await db
    .selectFrom('code_hooks')
    .selectAll()
    .where('project_id', '=', rights.project.id)
    .orderBy('created_at')
    .execute();
  return {
    hooks: await Promise.all(rows.map((row) => hookView(db, row))),
    runs: (await recentRuns(db, rights.project.id)).map(runView),
    canManage: rights.manageProject,
  };
}

export async function createHook(ctx: Ctx, body: SaveCodeHookRequest): Promise<CodeHook> {
  const rights = await requireManage(ctx);
  checkMatcher(body.matcher);
  const db = hooksDb(ctx.base);
  const now = ctx.services.now();
  const sha = sha256Of(body.command);
  const row = await db
    .insertInto('code_hooks')
    .values({
      id: randomUUID(),
      project_id: rights.project.id,
      event: body.event,
      matcher: body.matcher,
      command: body.command,
      command_sha256: sha,
      timeout_ms: body.timeoutMs,
      required: body.required,
      enabled: body.enabled,
      source: 'manual',
      imported_from: null,
      // The maker typed the command: they are its reviewer.
      reviewed_by: ctx.principal.userId,
      reviewed_at: now,
      reviewed_command_sha256: sha,
      created_by: ctx.principal.userId,
      created_at: now,
      updated_at: now,
    })
    .returningAll()
    .executeTakeFirstOrThrow();
  return hookView(db, row);
}

export async function updateHook(ctx: Ctx, hookId: string, patch: CodeHookPatch): Promise<CodeHook> {
  const rights = await requireManage(ctx);
  const db = hooksDb(ctx.base);
  const current = await hookIn(db, rights.project.id, hookId);
  if (patch.matcher !== undefined) checkMatcher(patch.matcher);
  const command = patch.command ?? current.command;
  const changesCode =
    (patch.command !== undefined && patch.command !== current.command) ||
    (patch.matcher !== undefined && patch.matcher !== current.matcher) ||
    (patch.event !== undefined && patch.event !== current.event);
  const reviewed = changesCode || current.reviewed_command_sha256 === current.command_sha256;
  if (patch.enabled === true && !reviewed)
    throw conflict('Review this hook before you turn it on: read its command, then review it.');
  const now = ctx.services.now();
  const sha = sha256Of(command);
  const row = await db
    .updateTable('code_hooks')
    .set({
      event: patch.event ?? current.event,
      matcher: patch.matcher === undefined ? current.matcher : patch.matcher,
      command,
      command_sha256: sha,
      timeout_ms: patch.timeoutMs ?? current.timeout_ms,
      required: patch.required ?? current.required,
      enabled: patch.enabled ?? current.enabled,
      ...(changesCode ? { reviewed_by: ctx.principal.userId, reviewed_at: now, reviewed_command_sha256: sha } : {}),
      updated_at: now,
    })
    .where('id', '=', current.id)
    .returningAll()
    .executeTakeFirstOrThrow();
  return hookView(db, row);
}

/** A person read the command (named by its SHA-256) and turns the hook on or leaves it off. */
export async function reviewHook(ctx: Ctx, hookId: string, body: ReviewCodeHookRequest): Promise<CodeHook> {
  const rights = await requireManage(ctx);
  const db = hooksDb(ctx.base);
  const current = await hookIn(db, rights.project.id, hookId);
  if (current.command_sha256 !== body.commandSha256)
    throw conflict('The command changed since you read it: read it again, then review it.');
  if (body.enable) checkMatcher(current.matcher);
  const now = ctx.services.now();
  const row = await db
    .updateTable('code_hooks')
    .set({
      reviewed_by: ctx.principal.userId,
      reviewed_at: now,
      reviewed_command_sha256: current.command_sha256,
      enabled: body.enable,
      updated_at: now,
    })
    .where('id', '=', current.id)
    .returningAll()
    .executeTakeFirstOrThrow();
  return hookView(db, row);
}

/** Claude Code's hooks, as hooks that are OFF and unreviewed (a hook runs code: a person decides). */
export async function importHooks(ctx: Ctx, settingsJson: string, source: string): Promise<CodeHookList> {
  const rights = await requireManage(ctx);
  const parsed = parseClaudeHooks(settingsJson);
  if (!parsed.ok) throw validation(parsed.problem);
  const db = hooksDb(ctx.base);
  const now = ctx.services.now();
  for (const hook of parsed.hooks)
    await db
      .insertInto('code_hooks')
      .values({
        id: randomUUID(),
        project_id: rights.project.id,
        event: hook.event,
        matcher: hook.matcher,
        command: hook.command,
        command_sha256: sha256Of(hook.command),
        timeout_ms: hook.timeoutMs,
        required: false,
        enabled: false,
        source: 'import',
        imported_from: source,
        reviewed_by: null,
        reviewed_at: null,
        reviewed_command_sha256: null,
        created_by: ctx.principal.userId,
        created_at: now,
        updated_at: now,
      })
      .execute();
  return listHooks(ctx);
}

export async function deleteHook(ctx: Ctx, hookId: string): Promise<{ readonly id: string; readonly deleted: true }> {
  const rights = await requireManage(ctx);
  const db = hooksDb(ctx.base);
  await hookIn(db, rights.project.id, hookId);
  await db.deleteFrom('code_hooks').where('id', '=', hookId).execute();
  return { id: hookId, deleted: true };
}
