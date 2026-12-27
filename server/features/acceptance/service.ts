/**
 * The acceptance list's rules (round two, HORIZON, A5.46; docs/architecture/long-horizon.md), over one project's tree
 * and its tables. The file (`.cuck/acceptance.json`) is the list; the server holds what the file cannot be trusted
 * with (./migrations/0001_acceptance.sql):
 *
 *  - **an item counts only under criteria a person approved.** A project's list is ADOPTED once (`code_acceptance_lists`):
 *    when a person reads it on the panel, or when the server finds the file exactly as committed in the tree's HEAD;
 *    never from an agent's uncommitted file. Until then every item is `unapproved`. After that an item whose id,
 *    title or verify differ from the approved ones is `unapproved` and is never run or counted, until a person
 *    accepts a change (`decide`); an approved item taken out of the file is `missing` and counts as failing. The
 *    adopted init and smoke commands are the ones a session's start runs;
 *  - **only a run passes an item** (`markPassing`): the server runs the verify, records the command and its output,
 *    and writes `passes` from the exit code. While the list is enforced (switch `acceptanceList`), `passes: true`
 *    with no passing run of the current criteria behind it is `unverified`, never `passing`;
 *  - **criteria change through a card**: the agent's `propose` waits for a person's `decide`; accepting writes the
 *    file in the proposing session's tree (and the project's folder, where it still applies) and the approved
 *    criteria in one go (changed and new items start failing);
 *  - **the server's writes are remembered per tree** (`code_acceptance_writes`): what the list should hold there, so
 *    an agent's hand edit is put back (../sessions/session-end.ts), and every write re-reads the file under the tree's
 *    lock (a verify runs for minutes: a person's accept meanwhile is never lost).
 *
 * `ACCEPTANCE_RULES` is what the proof breaks (verify-acceptance.test.ts): each mutant turns one rule off.
 */
import { createHash, randomUUID } from 'node:crypto';
import {
  ACCEPTANCE_FILE,
  applyChange,
  criteriaKey,
  EMPTY_ACCEPTANCE,
  outputTail,
  parseAcceptance,
  serializeAcceptance,
  SPEC_FILE,
  verifyLine,
  withRun,
  type AcceptanceChange,
  type AcceptanceFile,
  type AcceptanceItem,
  type AcceptanceItemListing,
  type AcceptanceItemState,
  type AcceptanceListing,
  type AcceptanceVerify,
  type MarkPassingAnswer,
  type ProposeAnswer,
} from '@cuckcode/agent-runtime/tools';
import { conflict, notFound } from '../../core/errors.ts';
import { dateOf, jsonOf, type AcceptanceDb } from './repo.ts';

/** The rules a mutant breaks (the proof's negative controls); production always runs `ACCEPTANCE_RULES`. */
export interface AcceptanceRules {
  /** `markPassing` runs the verify (off: the "evidence typed, not run" mutant records a pass without running). */
  readonly runsVerify: boolean;
  /** Criteria differing from the approved ones do not count (off: the "criteria editable" mutant). */
  readonly criteriaNeedApproval: boolean;
  /** A pass counts only for the criteria it ran under (off: a pass of OLD criteria counts for changed ones). */
  readonly runMatchesCriteria: boolean;
}

export const ACCEPTANCE_RULES: AcceptanceRules = {
  runsVerify: true,
  criteriaNeedApproval: true,
  runMatchesCriteria: true,
};

export const MAX_PENDING_PROPOSALS = 20;
/** The output a run keeps in the table. */
export const MAX_RUN_OUTPUT = 8_000;

export interface RunResult {
  /** Null: it did not finish (timed out, or stopped). */
  readonly exitCode: number | null;
  readonly output: string;
}

/** Where the list lives and how its commands run, for one request (./host.ts builds the real one). */
export interface AcceptanceTree {
  /** The tree's identity (its root): writes to one tree are serialised, and remembered under it. */
  readonly key: string;
  /** A root-relative file as committed in the tree's HEAD (null: not committed, or no git). */
  committed(path: string): Promise<string | null>;
  /** Reads a root-relative file (null: absent). */
  read(path: string): Promise<string | null>;
  /** Writes a root-relative file whole (its folder made). */
  write(path: string, text: string): Promise<void>;
  /** Runs a shell command at the tree's root. */
  run(command: string, signal: AbortSignal): Promise<RunResult>;
  /** The command of a named check of the project's definition of done; null when it has none to run. */
  checkCommand(checkId: string): Promise<string | null>;
}

export interface AcceptanceContext {
  readonly db: AcceptanceDb;
  readonly orgId: string;
  readonly projectId: string;
  readonly tree: AcceptanceTree;
  /** Switch `acceptanceList`: only a run of the server's makes an item passing. */
  readonly enforced: boolean;
  /** Who reads: a person's read (the panel) adopts the list as it stands; the agent's and the server's never do. */
  readonly reader: { readonly kind: 'person'; readonly userId: string } | { readonly kind: 'agent' };
  readonly now: () => Date;
  readonly rules?: AcceptanceRules;
}

export const ACCEPTANCE_PATH = ACCEPTANCE_FILE;
export const SPEC_PATH = SPEC_FILE;

export const criteriaHash = (item: Pick<AcceptanceItem, 'id' | 'title' | 'verify'>): string =>
  createHash('sha256').update(criteriaKey(item)).digest('hex').slice(0, 32);

export interface ReadList {
  readonly exists: boolean;
  /** The parsed list (empty when absent or unreadable). */
  readonly file: AcceptanceFile;
  readonly error: string | null;
  /** The file's text (null: absent). */
  readonly raw: string | null;
}

export async function readList(tree: AcceptanceTree): Promise<ReadList> {
  const raw = await tree.read(ACCEPTANCE_PATH);
  if (raw === null) return { exists: false, file: EMPTY_ACCEPTANCE, error: null, raw };
  const parsed = parseAcceptance(raw);
  return parsed.ok
    ? { exists: true, file: parsed.value, error: null, raw }
    : { exists: true, file: EMPTY_ACCEPTANCE, error: parsed.error, raw };
}

/** One write at a time per tree (a verify's evidence, a person's accept): each re-reads the file first. */
const locks = new Map<string, Promise<unknown>>();
export function withTreeLock<T>(key: string, work: () => Promise<T>): Promise<T> {
  const before = locks.get(key) ?? Promise.resolve();
  const next = before.then(work, work);
  const settled = next.catch(() => undefined);
  locks.set(key, settled);
  void settled.then(() => {
    if (locks.get(key) === settled) locks.delete(key);
  });
  return next;
}

/** The project's adopted list (the approved commands and spec), or null before it is adopted. */
export interface AdoptedList {
  readonly init: string | null;
  readonly smoke: string | null;
  readonly spec: string | null;
  readonly adoptedBy: string | null;
}

export async function adoptedList(ctx: AcceptanceContext): Promise<AdoptedList | null> {
  const row = await ctx.db
    .selectFrom('code_acceptance_lists')
    .selectAll()
    .where('org_id', '=', ctx.orgId)
    .where('project_id', '=', ctx.projectId)
    .executeTakeFirst();
  return row === undefined ? null : { init: row.init, smoke: row.smoke, spec: row.spec, adoptedBy: row.adopted_by };
}

/** Remembers the server's write of `file` in the tree (what the list should hold there). */
async function rememberWrite(ctx: AcceptanceContext, tree: AcceptanceTree, file: string, body: string): Promise<void> {
  const values = { body, at: ctx.now() };
  await ctx.db
    .insertInto('code_acceptance_writes')
    .values({ org_id: ctx.orgId, project_id: ctx.projectId, tree: tree.key, file, ...values })
    .onConflict((c) => c.columns(['org_id', 'project_id', 'tree', 'file']).doUpdateSet(values))
    .execute();
}

/** Writes the list into `tree` and remembers it. */
async function writeList(ctx: AcceptanceContext, tree: AcceptanceTree, file: AcceptanceFile): Promise<void> {
  const text = serializeAcceptance(file);
  await tree.write(ACCEPTANCE_PATH, text);
  await rememberWrite(ctx, tree, ACCEPTANCE_PATH, text);
}

/**
 * What `file` should hold in the tree (the acceptance list or the spec): the server's last write there, else what the
 * tree's HEAD has, else (the spec) the copy adopted with the list; null: nothing to hold it to.
 */
export async function expectedText(ctx: AcceptanceContext, file: string): Promise<string | null> {
  const row = await ctx.db
    .selectFrom('code_acceptance_writes')
    .select('body')
    .where('org_id', '=', ctx.orgId)
    .where('project_id', '=', ctx.projectId)
    .where('tree', '=', ctx.tree.key)
    .where('file', '=', file)
    .executeTakeFirst();
  if (row !== undefined) return row.body;
  const committed = await ctx.tree.committed(file);
  if (committed !== null) return committed;
  return file === SPEC_PATH ? ((await adoptedList(ctx))?.spec ?? null) : null;
}

/**
 * Puts the acceptance list and the spec back where they differ from what they should hold (an agent's hand edit),
 * and answers which ones it put back. Only files there is something to hold to (`expectedText`).
 */
export async function restoreGuarded(ctx: AcceptanceContext): Promise<readonly string[]> {
  return withTreeLock(ctx.tree.key, async () => {
    const restored: string[] = [];
    for (const file of [ACCEPTANCE_PATH, SPEC_PATH]) {
      const expected = await expectedText(ctx, file);
      if (expected === null) continue;
      const current = await ctx.tree.read(file);
      if (current === expected) continue;
      await ctx.tree.write(file, expected);
      restored.push(file);
    }
    return restored;
  });
}

interface RunRow {
  readonly itemId: string;
  readonly criteriaHash: string;
  readonly command: string;
  readonly exitCode: number | null;
  readonly output: string;
  readonly sessionId: string | null;
  readonly at: Date;
}

const keys = (ctx: AcceptanceContext) => ({ org: ctx.orgId, project: ctx.projectId });

/** Whether `list` may be adopted on this read: a person's read, or the file exactly as the tree's HEAD has it. */
async function adoptable(ctx: AcceptanceContext, list: ReadList): Promise<boolean> {
  if (!list.exists || list.error !== null || list.raw === null) return false;
  if (ctx.reader.kind === 'person') return true;
  return (await ctx.tree.committed(ACCEPTANCE_PATH)) === list.raw;
}

export interface ApprovedCriteria {
  /** Item id → its approved criteria hash. */
  readonly hashes: ReadonlyMap<string, string>;
  /** The approved items' criteria (to show a `missing` one). */
  readonly items: readonly Pick<AcceptanceItem, 'id' | 'title' | 'verify'>[];
  readonly adopted: AdoptedList | null;
}

/** The approved criteria; the list is adopted on the first read that may (see `adoptable`), and only once. */
export async function approvedCriteria(ctx: AcceptanceContext, list: ReadList): Promise<ApprovedCriteria> {
  const { org, project } = keys(ctx);
  let adopted = await adoptedList(ctx);
  if (adopted === null && (await adoptable(ctx, list))) {
    const spec = await ctx.tree.read(SPEC_PATH);
    const values = {
      init: list.file.init,
      smoke: list.file.smoke,
      spec,
      adopted_by: ctx.reader.kind === 'person' ? ctx.reader.userId : null,
      adopted_at: ctx.now(),
    };
    const inserted = await ctx.db
      .insertInto('code_acceptance_lists')
      .values({ org_id: org, project_id: project, ...values })
      .onConflict((c) => c.columns(['org_id', 'project_id']).doNothing())
      .executeTakeFirst();
    // Another read adopted it first: theirs stands.
    if (Number(inserted.numInsertedOrUpdatedRows ?? 0n) > 0)
      await approve(ctx, list.file.items, ctx.reader.kind === 'person' ? ctx.reader.userId : null);
    adopted = await adoptedList(ctx);
  }
  const rows = await ctx.db
    .selectFrom('code_acceptance_items')
    .select(['item_id', 'criteria_hash', 'title', 'verify'])
    .where('org_id', '=', org)
    .where('project_id', '=', project)
    .orderBy('item_id')
    .execute();
  return {
    hashes: new Map(rows.map((row) => [row.item_id, row.criteria_hash])),
    items: rows.map((row) => ({ id: row.item_id, title: row.title, verify: jsonOf(row.verify) })),
    adopted,
  };
}

async function approve(
  ctx: AcceptanceContext,
  items: readonly Pick<AcceptanceItem, 'id' | 'title' | 'verify'>[],
  userId: string | null,
): Promise<void> {
  const { org, project } = keys(ctx);
  const at = ctx.now();
  for (const item of items) {
    const values = {
      title: item.title,
      verify: JSON.stringify(item.verify),
      criteria_hash: criteriaHash(item),
      approved_by: userId,
      approved_at: at,
    };
    await ctx.db
      .insertInto('code_acceptance_items')
      .values({ org_id: org, project_id: project, item_id: item.id, ...values })
      .onConflict((c) => c.columns(['org_id', 'project_id', 'item_id']).doUpdateSet(values))
      .execute();
  }
}

/** The newest run of each item. */
async function latestRuns(ctx: AcceptanceContext): Promise<ReadonlyMap<string, RunRow>> {
  const { org, project } = keys(ctx);
  const rows = await ctx.db
    .selectFrom('code_acceptance_runs')
    .selectAll()
    .where('org_id', '=', org)
    .where('project_id', '=', project)
    .orderBy('at')
    .execute();
  const out = new Map<string, RunRow>();
  for (const row of rows)
    out.set(row.item_id, {
      itemId: row.item_id,
      criteriaHash: row.criteria_hash,
      command: row.command,
      exitCode: row.exit_code,
      output: row.output,
      sessionId: row.session_id,
      at: dateOf(row.at),
    });
  return out;
}

/** One item's state (pure): see this file's head. */
export function stateOf(
  item: AcceptanceItem,
  approvedHash: string | undefined,
  run: RunRow | undefined,
  enforced: boolean,
  rules: AcceptanceRules = ACCEPTANCE_RULES,
): AcceptanceItemState {
  const hash = criteriaHash(item);
  if (enforced && rules.criteriaNeedApproval && approvedHash !== hash) return 'unapproved';
  if (!enforced) return item.passes ? 'passing' : 'failing';
  const passedRun = (!rules.runMatchesCriteria || run?.criteriaHash === hash) && run?.exitCode === 0;
  if (passedRun && item.passes) return 'passing';
  return item.passes ? 'unverified' : 'failing';
}

export interface ItemView extends AcceptanceItemListing {
  readonly verifyKind: 'command' | 'check';
  readonly verifyValue: string;
  readonly approved: boolean;
  readonly evidence: AcceptanceItem['evidence'];
}

export interface AcceptanceState {
  readonly list: ReadList;
  /** The file's items, then the approved ones missing from it (`missing`). */
  readonly items: readonly ItemView[];
  readonly counts: AcceptanceListing['counts'];
  /** The spec as it should be (the committed or adopted copy, see `expectedText`), else the file's. */
  readonly spec: string | null;
  /** The spec in the tree differs from that copy (an edit outside a person's hands). */
  readonly specChanged: boolean;
  readonly adopted: AdoptedList | null;
}

const verifyParts = (verify: AcceptanceVerify): { kind: 'command' | 'check'; value: string } =>
  'command' in verify ? { kind: 'command', value: verify.command } : { kind: 'check', value: verify.check };

/** The list as it stands: each item's state, the counts and the spec. */
export async function acceptanceState(ctx: AcceptanceContext): Promise<AcceptanceState> {
  const rules = ctx.rules ?? ACCEPTANCE_RULES;
  const list = await readList(ctx.tree);
  const approved = await approvedCriteria(ctx, list);
  const runs = await latestRuns(ctx);
  const lastRunOf = (run: RunRow | undefined): ItemView['lastRun'] =>
    run === undefined
      ? null
      : {
          passed: run.exitCode === 0,
          exitCode: run.exitCode,
          at: run.at.toISOString(),
          output: outputTail(run.output, 1_200),
        };
  const items = list.file.items.map((item): ItemView => {
    const run = runs.get(item.id);
    const parts = verifyParts(item.verify);
    // Before the list is adopted nothing is approved: while enforced, every item waits for a person.
    return {
      id: item.id,
      title: item.title,
      verify: verifyLine(item.verify),
      verifyKind: parts.kind,
      verifyValue: parts.value,
      state: stateOf(item, approved.hashes.get(item.id), run, ctx.enforced, rules),
      approved: approved.hashes.get(item.id) === criteriaHash(item),
      lastRun: lastRunOf(run),
      evidence: item.evidence,
    };
  });
  // An approved item gone from the file still counts, as failing, until a person accepts its removal.
  const inFile = new Set(list.file.items.map((item) => item.id));
  const missing =
    list.error !== null
      ? []
      : approved.items
          .filter((item) => !inFile.has(item.id))
          .map((item): ItemView => {
            const parts = verifyParts(item.verify);
            return {
              id: item.id,
              title: item.title,
              verify: verifyLine(item.verify),
              verifyKind: parts.kind,
              verifyValue: parts.value,
              state: 'missing',
              approved: true,
              lastRun: lastRunOf(runs.get(item.id)),
              evidence: [],
            };
          });
  const all = [...items, ...missing];
  const count = (state: AcceptanceItemState): number => all.filter((item) => item.state === state).length;
  const inTree = await ctx.tree.read(SPEC_PATH);
  const expected = await expectedText(ctx, SPEC_PATH);
  const spec = expected ?? inTree;
  return {
    list,
    items: all,
    counts: {
      total: all.length,
      passing: count('passing'),
      failing: count('failing') + count('missing'),
      unverified: count('unverified'),
      unapproved: count('unapproved'),
      missing: count('missing'),
    },
    spec: spec === null || spec.trim() === '' ? null : spec.trim().slice(0, 6_000),
    specChanged: expected !== null && inTree !== expected,
    adopted: approved.adopted,
  };
}

export async function pendingCount(ctx: AcceptanceContext): Promise<number> {
  const { org, project } = keys(ctx);
  const row = await ctx.db
    .selectFrom('code_acceptance_proposals')
    .select((eb) => eb.fn.countAll<string | number>().as('n'))
    .where('org_id', '=', org)
    .where('project_id', '=', project)
    .where('status', '=', 'pending')
    .executeTakeFirst();
  return Number(row?.n ?? 0);
}

/** The agent's view (`get_acceptance`). */
export async function acceptanceListing(ctx: AcceptanceContext): Promise<AcceptanceListing> {
  const state = await acceptanceState(ctx);
  return {
    file: ACCEPTANCE_PATH,
    exists: state.list.exists,
    error: state.list.error,
    enforced: ctx.enforced,
    init: state.adopted?.init ?? state.list.file.init,
    smoke: state.adopted?.smoke ?? state.list.file.smoke,
    items: state.items.map(({ id, title, verify, state: itemState, lastRun }) => ({
      id,
      title,
      verify,
      state: itemState,
      lastRun,
    })),
    counts: state.counts,
    spec: state.spec,
    pendingProposals: await pendingCount(ctx),
  };
}

/**
 * Runs one item's verify and records it: the run's row (every run, failing ones too), and the file's `passes` and
 * evidence from its exit code. A failing run answers `ok: false` with the output's end.
 */
export async function markPassing(
  ctx: AcceptanceContext,
  itemId: string,
  sessionId: string | null,
  signal: AbortSignal,
): Promise<MarkPassingAnswer> {
  const rules = ctx.rules ?? ACCEPTANCE_RULES;
  const state = await acceptanceState(ctx);
  if (state.list.error !== null)
    return { ok: false, reason: `the acceptance list cannot be read: ${state.list.error}` };
  const item = state.list.file.items.find((candidate) => candidate.id === itemId);
  const view = state.items.find((candidate) => candidate.id === itemId);
  if (view?.state === 'missing')
    return {
      ok: false,
      reason: `${itemId} was approved and is gone from the file: it counts as failing until a person accepts its removal (propose_acceptance_change)`,
    };
  if (item === undefined || view === undefined)
    return { ok: false, reason: `there is no item ${itemId} (get_acceptance lists them)` };
  if (view.state === 'unapproved')
    return {
      ok: false,
      reason: `${itemId}'s criteria differ from what a person approved; it cannot be run until they accept them (propose_acceptance_change)`,
    };
  const command = 'command' in item.verify ? item.verify.command : await ctx.tree.checkCommand(item.verify.check);
  if (command === null)
    return {
      ok: false,
      reason: `the definition of done has no check "${'check' in item.verify ? item.verify.check : ''}" with a command to run`,
    };
  const result: RunResult = rules.runsVerify
    ? await ctx.tree.run(command, signal)
    : { exitCode: 0, output: '(recorded without running)' };
  const at = ctx.now();
  const { org, project } = keys(ctx);
  await ctx.db
    .insertInto('code_acceptance_runs')
    .values({
      id: randomUUID(),
      org_id: org,
      project_id: project,
      item_id: itemId,
      criteria_hash: criteriaHash(item),
      command,
      exit_code: result.exitCode,
      output: outputTail(result.output, MAX_RUN_OUTPUT),
      session_id: sessionId,
      at,
    })
    .execute();
  const passed = result.exitCode === 0;
  // The verify ran for minutes: write onto the file as it is NOW (a person may have accepted a change meanwhile).
  const written = await withTreeLock(ctx.tree.key, async (): Promise<string | null> => {
    const fresh = await readList(ctx.tree);
    if (fresh.error !== null) return `the acceptance list became unreadable while it ran: ${fresh.error}`;
    const now = fresh.file.items.find((candidate) => candidate.id === itemId);
    if (now === undefined) return `${itemId} left the list while it ran`;
    if (criteriaHash(now) !== criteriaHash(item)) return `${itemId}'s criteria changed while it ran: run it again`;
    await writeList(
      ctx,
      ctx.tree,
      withRun(fresh.file, itemId, {
        command,
        exitCode: result.exitCode,
        passed,
        output: result.output,
        at: at.toISOString(),
      }),
    );
    return null;
  });
  if (written !== null) return { ok: false, reason: written, ran: true };
  const tail = outputTail(result.output, 2_000);
  if (!passed)
    return {
      ok: false,
      ran: true,
      reason: `${itemId}'s verify failed (${result.exitCode === null ? 'it did not finish' : `exit ${String(result.exitCode)}`}): it stays failing. \`${command}\` ended with:\n${tail}`,
    };
  const after = await acceptanceState(ctx);
  const listed = after.items.find((candidate) => candidate.id === itemId);
  if (listed === undefined) return { ok: false, reason: `${itemId} left the list while it ran` };
  const { id, title, verify, state: itemState, lastRun } = listed;
  return { ok: true, item: { id, title, verify, state: itemState, lastRun }, command, output: tail };
}

/** The approved items no longer in the file (`missing`): a change may remove them. */
async function goneIds(ctx: AcceptanceContext, list: ReadList): Promise<ReadonlySet<string>> {
  const approved = await approvedCriteria(ctx, list);
  const inFile = new Set(list.file.items.map((item) => item.id));
  return new Set(approved.items.map((item) => item.id).filter((id) => !inFile.has(id)));
}

/** Files the agent's change for a person (it must apply to the list as it is now). */
export async function propose(
  ctx: AcceptanceContext,
  change: AcceptanceChange,
  reason: string,
  sessionId: string | null,
): Promise<ProposeAnswer> {
  const list = await readList(ctx.tree);
  if (list.error !== null) return { ok: false, reason: `the acceptance list cannot be read: ${list.error}` };
  const applied = applyChange(list.file, change, await goneIds(ctx, list));
  if (!applied.ok) return { ok: false, reason: applied.error };
  if ((await pendingCount(ctx)) >= MAX_PENDING_PROPOSALS)
    return { ok: false, reason: `${String(MAX_PENDING_PROPOSALS)} proposals already wait for a person` };
  const id = randomUUID();
  const { org, project } = keys(ctx);
  await ctx.db
    .insertInto('code_acceptance_proposals')
    .values({
      id,
      org_id: org,
      project_id: project,
      change: JSON.stringify(change),
      reason: reason.trim().slice(0, 2_000),
      status: 'pending',
      session_id: sessionId,
      proposed_at: ctx.now(),
      decided_by: null,
      decided_at: null,
      outcome: null,
    })
    .execute();
  return { ok: true, proposalId: id };
}

export interface ProposalView {
  readonly id: string;
  readonly reason: string;
  readonly change: AcceptanceChange;
  readonly status: 'pending' | 'accepted' | 'dropped';
  readonly sessionId: string | null;
  readonly proposedAt: string;
  readonly decidedAt: string | null;
  readonly outcome: string | null;
}

/** The pending proposals and the last few decided ones, newest first. */
export async function proposals(ctx: AcceptanceContext): Promise<readonly ProposalView[]> {
  const { org, project } = keys(ctx);
  const rows = await ctx.db
    .selectFrom('code_acceptance_proposals')
    .selectAll()
    .where('org_id', '=', org)
    .where('project_id', '=', project)
    .orderBy('proposed_at', 'desc')
    .limit(40)
    .execute();
  const views = rows.map((row): ProposalView => ({
    id: row.id,
    reason: row.reason,
    change: jsonOf(row.change),
    status: row.status,
    sessionId: row.session_id,
    proposedAt: dateOf(row.proposed_at).toISOString(),
    decidedAt: row.decided_at === null ? null : dateOf(row.decided_at).toISOString(),
    outcome: row.outcome,
  }));
  return [
    ...views.filter((view) => view.status === 'pending'),
    ...views.filter((view) => view.status !== 'pending').slice(0, 10),
  ];
}

/** The session that proposed it (its tree is where an accepted change is written first). */
export async function proposalSession(ctx: AcceptanceContext, proposalId: string): Promise<string | null> {
  const row = await ctx.db
    .selectFrom('code_acceptance_proposals')
    .select('session_id')
    .where('org_id', '=', ctx.orgId)
    .where('project_id', '=', ctx.projectId)
    .where('id', '=', proposalId)
    .executeTakeFirst();
  return row?.session_id ?? null;
}

/**
 * A person's answer to a proposal: accept writes the file in `ctx`'s tree (the proposing session's) and the approved
 * criteria; `also` are other trees it is written into where it still applies (the project's folder). Drop only
 * closes it.
 */
export async function decide(
  ctx: AcceptanceContext,
  proposalId: string,
  answer: 'accept' | 'drop',
  userId: string,
  also: readonly AcceptanceTree[] = [],
): Promise<void> {
  const { org, project } = keys(ctx);
  const row = await ctx.db
    .selectFrom('code_acceptance_proposals')
    .selectAll()
    .where('org_id', '=', org)
    .where('project_id', '=', project)
    .where('id', '=', proposalId)
    .executeTakeFirst();
  if (row === undefined) throw notFound('That proposal');
  if (row.status !== 'pending') throw conflict(`That proposal was already ${row.status}.`);
  const close = (status: 'accepted' | 'dropped', outcome: string | null) =>
    ctx.db
      .updateTable('code_acceptance_proposals')
      .set({ status, decided_by: userId, decided_at: ctx.now(), outcome })
      .where('id', '=', proposalId)
      .where('status', '=', 'pending')
      .execute();
  if (answer === 'drop') {
    await close('dropped', null);
    return;
  }
  const change: AcceptanceChange = jsonOf(row.change);
  // A person decides: their read adopts the list as it stands first, so accepting the first change never approves
  // edits made outside a card afterwards.
  const deciding: AcceptanceContext = { ...ctx, reader: { kind: 'person', userId } };
  const written = await withTreeLock(ctx.tree.key, async () => {
    const list = await readList(ctx.tree);
    if (list.error !== null) throw conflict(`The acceptance list cannot be read: ${list.error}`);
    const gone = await goneIds(deciding, list);
    const applied = applyChange(list.file, change, gone);
    if (!applied.ok) throw conflict(`The proposal no longer applies: ${applied.error}`);
    await writeList(ctx, ctx.tree, applied.value);
    return applied.value;
  });
  // A list a person's first accepted change created is adopted with it.
  await ctx.db
    .insertInto('code_acceptance_lists')
    .values({
      org_id: org,
      project_id: project,
      init: written.init,
      smoke: written.smoke,
      spec: await ctx.tree.read(SPEC_PATH),
      adopted_by: userId,
      adopted_at: ctx.now(),
    })
    .onConflict((c) => c.columns(['org_id', 'project_id']).doNothing())
    .execute();
  for (const tree of also) {
    if (tree.key === ctx.tree.key) continue;
    await withTreeLock(tree.key, async () => {
      const list = await readList(tree);
      if (!list.exists || list.error !== null) return;
      const applied = applyChange(list.file, change, await goneIds(deciding, list));
      if (applied.ok) await writeList(ctx, tree, applied.value);
    });
  }
  await approve(ctx, [...change.add, ...change.change], userId);
  if (change.remove.length > 0)
    await ctx.db
      .deleteFrom('code_acceptance_items')
      .where('org_id', '=', org)
      .where('project_id', '=', project)
      .where('item_id', 'in', [...change.remove])
      .execute();
  if (change.init !== undefined || change.smoke !== undefined)
    await ctx.db
      .updateTable('code_acceptance_lists')
      .set({
        ...(change.init === undefined ? {} : { init: change.init }),
        ...(change.smoke === undefined ? {} : { smoke: change.smoke }),
      })
      .where('org_id', '=', org)
      .where('project_id', '=', project)
      .execute();
  await close('accepted', null);
}
