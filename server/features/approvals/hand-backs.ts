/**
 * Hand-backs (A2.42, 2026-11-15): anything the agent asks a person to run or approve is a card with Run and
 * Copy (src/api/contract/hand-backs.ts), never text to retype.
 *
 *   offer  a refused command (its rule named: packages/agent-runtime/src/gate.ts › Refusal), or one the agent asks a
 *          person to run, becomes a `hand_back` part bound to the sha-256 of its exact command and cwd
 *   run    the person's one tap IS the approval: scoped to exactly that command (the hash, and the command re-hashed),
 *          audited, single use (the guarded update on `status = 'offered'` is the claim, so two taps run it once),
 *          then the command runs on the session's host through the HandBackRunner and its result lands on the card
 *
 * A changed command is a different hash: it is refused and needs a fresh hand-back. Copy is the client's own (the
 * page's clipboard, the terminal's OSC 52): it changes nothing here.
 *
 * Where the command runs is the session's host (its tool host or the project's sandbox runner): the sessions wiring
 * registers it with `setHandBackRunner` (cc55's hook). Without one, Run is refused with that reason and Copy still
 * works.
 */
import { randomUUID } from 'node:crypto';
import type { ColumnType, Kysely, Selectable } from 'kysely';
import type { HandBackPart, HandBackResult, RunHandBackRequest } from '../../../src/api/contract/index.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { conflict, notFound, validation } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import { hashArgs } from './service.ts';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
export type HandBackTables = {
  hand_backs: {
    id: string;
    org_id: string;
    user_id: string;
    session_id: string;
    project_id: string;
    kind: 'run' | 'approve';
    command: string;
    cwd: string | null;
    args_hash: string;
    rule_id: string | null;
    rule_text: string | null;
    status: HandBackPart['status'];
    result: ColumnType<HandBackResult | null, string | null, string | null>;
    created_at: Date;
    ran_at: Date | null;
    ran_by: string | null;
  };
};

type HandBackDb = Kysely<CoreTables & HandBackTables>;
const handBackDb = (db: Kysely<CoreTables>): HandBackDb => db.$extendTables<HandBackTables>();
type Row = Selectable<HandBackTables['hand_backs']>;

/** Whose card, in which organisation (the person the agent works for). */
export interface HandBackOwner {
  readonly userId: string;
  readonly orgId: string;
  readonly displayName: string;
}

/** Runs one handed-back command on the session's host, exactly as given. */
export interface HandBackRunner {
  run(
    input: {
      readonly sessionId: string;
      readonly projectId: string;
      readonly command: string;
      readonly cwd: string | null;
      readonly userId: string;
      readonly orgId: string;
    },
    signal: AbortSignal,
  ): Promise<HandBackResult>;
}

const RUNNERS = new WeakMap<AppServices, HandBackRunner>();

/** The sessions wiring registers where handed-back commands run (one runner per server process). */
export function setHandBackRunner(services: AppServices, runner: HandBackRunner | null): void {
  if (runner === null) RUNNERS.delete(services);
  else RUNNERS.set(services, runner);
}

/** The rules a mutant breaks (the proof: server/features/approvals/verify-hand-backs.test.ts). */
export interface HandBackRules {
  /** A Run claims the card once: a second Run is refused. */
  readonly singleUse: boolean;
  /** Only the offered command runs: another command, or another hash, is refused. */
  readonly exactCommand: boolean;
}

export const HAND_BACK_RULES: HandBackRules = { singleUse: true, exactCommand: true };

const RULES = new WeakMap<AppServices, HandBackRules>();

/** Test seam (the proof's mutants): the app never sets it, so the routes run HAND_BACK_RULES. */
export function setHandBackRules(services: AppServices, rules: HandBackRules | null): void {
  if (rules === null) RULES.delete(services);
  else RULES.set(services, rules);
}

export const handBackRulesOf = (services: AppServices): HandBackRules => RULES.get(services) ?? HAND_BACK_RULES;

/** What the one-time approval is bound to: the canonical {command, cwd} (src/lib/args-hash.ts computes the same). */
export const handBackHash = (command: string, cwd: string | null): string => hashArgs({ command, cwd });

const MAX_OUTPUT = 16_000;

function toPart(row: Row): HandBackPart {
  return {
    type: 'hand_back',
    id: row.id,
    kind: row.kind,
    command: row.command,
    cwd: row.cwd,
    sessionId: row.session_id,
    refusal: row.rule_id === null ? null : { ruleId: row.rule_id, rule: row.rule_text ?? '' },
    argsHash: row.args_hash,
    status: row.status,
    result: row.result,
    createdAt: row.created_at.toISOString(),
    ranAt: row.ran_at === null ? null : row.ran_at.toISOString(),
  };
}

async function audit(
  db: Kysely<CoreTables>,
  services: AppServices,
  owner: HandBackOwner,
  action: 'approval.requested' | 'approval.executed' | 'approval.completed',
  row: Row,
  ip: string | null,
  details: Readonly<Record<string, unknown>> = {},
): Promise<void> {
  await services.hooks.recordAudit(db, {
    orgId: row.org_id,
    action,
    actorId: owner.userId,
    actorName: owner.displayName,
    targetKind: 'approval',
    targetId: row.id,
    targetLabel: `Run: ${row.command.slice(0, 120)}`,
    ipAddress: ip,
    details: { handBack: true, argsHash: row.args_hash, ruleId: row.rule_id, sessionId: row.session_id, ...details },
  });
}

export interface HandBackSpec {
  readonly sessionId: string;
  readonly projectId: string;
  readonly kind?: 'run' | 'approve';
  readonly command: string;
  readonly cwd?: string | null;
  /** The rule that refused it (the gate's Refusal), or null when the agent hands it back of its own accord. */
  readonly refusal: { readonly ruleId: string; readonly rule: string } | null;
}

/** Offers one command back to the person: the card's part, ready for the transcript. Runs in their tenant handle. */
export async function offerHandBack(
  db: Kysely<CoreTables>,
  services: AppServices,
  owner: HandBackOwner,
  spec: HandBackSpec,
): Promise<HandBackPart> {
  const command = spec.command.trim();
  if (command === '' || command.length > 8_000) throw validation('A handed-back command is 1 to 8000 characters.');
  const cwd = spec.cwd ?? null;
  const row = await handBackDb(db)
    .insertInto('hand_backs')
    .values({
      id: randomUUID(),
      org_id: owner.orgId,
      user_id: owner.userId,
      session_id: spec.sessionId,
      project_id: spec.projectId,
      kind: spec.kind ?? 'run',
      command,
      cwd,
      args_hash: handBackHash(command, cwd),
      rule_id: spec.refusal?.ruleId ?? null,
      rule_text: spec.refusal?.rule ?? null,
      status: 'offered',
      result: null,
      created_at: services.now(),
      ran_at: null,
      ran_by: null,
    })
    .returningAll()
    .executeTakeFirstOrThrow();
  await audit(db, services, owner, 'approval.requested', row, null);
  return toPart(row);
}

export async function getHandBack(db: Kysely<CoreTables>, id: string): Promise<HandBackPart> {
  const row = await handBackDb(db).selectFrom('hand_backs').selectAll().where('id', '=', id).executeTakeFirst();
  if (row === undefined) throw notFound('That card');
  return toPart(row);
}

/**
 * Run: the tap is the approval (exactly this command, once, audited), then the run. The claim and the result are
 * written in the caller's transaction; the command runs between them.
 */
export async function runHandBack(
  db: Kysely<CoreTables>,
  services: AppServices,
  owner: HandBackOwner,
  id: string,
  body: RunHandBackRequest,
  ip: string | null,
  signal: AbortSignal,
  rules: HandBackRules = HAND_BACK_RULES,
): Promise<HandBackPart> {
  const handle = handBackDb(db);
  const row = await handle.selectFrom('hand_backs').selectAll().where('id', '=', id).executeTakeFirst();
  if (row === undefined) throw notFound('That card');
  if (
    rules.exactCommand &&
    (body.argsHash !== row.args_hash || handBackHash(body.command, row.cwd) !== row.args_hash)
  ) {
    throw conflict('This is not the command that was approved: a changed command needs a fresh approval.');
  }
  if (rules.singleUse && row.status !== 'offered') {
    throw conflict('This Run was already used: running it again needs a fresh approval.');
  }
  const runner = RUNNERS.get(services);
  if (runner === undefined) throw conflict('Nothing here can run it: copy the command and run it yourself.');
  const now = services.now();
  let claim = handle
    .updateTable('hand_backs')
    .set({ status: 'running', ran_at: now, ran_by: owner.userId })
    .where('id', '=', row.id);
  if (rules.singleUse) claim = claim.where('status', '=', 'offered');
  const claimed = await claim.returningAll().executeTakeFirst();
  if (claimed === undefined) throw conflict('This Run was already used: running it again needs a fresh approval.');
  // What runs is the stored command when the rules hold (the one approved), whatever else was sent.
  const command = rules.exactCommand ? row.command : body.command;
  await audit(db, services, owner, 'approval.executed', claimed, ip, { command });
  let result: HandBackResult;
  let ok: boolean;
  try {
    result = await runner.run(
      {
        sessionId: row.session_id,
        projectId: row.project_id,
        command,
        cwd: row.cwd,
        userId: owner.userId,
        orgId: row.org_id,
      },
      signal,
    );
    ok = result.exitCode === 0;
  } catch (error) {
    result = {
      exitCode: null,
      output: error instanceof Error ? error.message : 'the command could not run',
      durationMs: 0,
    };
    ok = false;
  }
  const kept: HandBackResult = { ...result, output: result.output.slice(-MAX_OUTPUT) };
  const done = await handle
    .updateTable('hand_backs')
    .set({ status: ok ? 'succeeded' : 'failed', result: JSON.stringify(kept) })
    .where('id', '=', row.id)
    .returningAll()
    .executeTakeFirstOrThrow();
  await audit(db, services, owner, 'approval.completed', done, ip, { exitCode: kept.exitCode });
  return toPart(done);
}
