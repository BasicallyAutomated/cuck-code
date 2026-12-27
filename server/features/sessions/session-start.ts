/**
 * A session's start, mechanically (round two, HORIZON, A5.46; docs/architecture/long-horizon.md): the starting
 * context's slots HORIZON owns (./start-context.ts places them), for an in-hub session and for a Claude Code run alike.
 *
 *   smoke       where the work is (the tree, its branch, uncommitted files, `git log -10`), then the project's init
 *               and smoke check, run ONCE per session in-hub (the init once per tree, never stopped midway; a stop
 *               leaves them "not run", never red). A Claude Code run never runs them at its start (it has seconds):
 *               it is told to, with the newest result in its folder. A red smoke check is the first task, and the
 *               session-end gate holds the first turn that changes files to it, unless the turn says why it stays
 *               red (`Smoke waived: …`)                                                            switch sessionStart
 *   plan        the plan document's Progress (what remains), and the ExecPlan sections it lacks    switch sessionStart
 *   acceptance  the open acceptance items and the frozen spec's goals and non-goals              switch acceptanceList
 *   handoff     where the last session left off: its Progress and what is still open             switch sessionStart
 *   fileLedger  the files this session touched, each with why (or the last session's, at a new session's start)
 *                                                                                               switch fileStateLedger
 *
 * The smoke command is the acceptance list's APPROVED `smoke` (adopted with the list, changed only by a person's card),
 * else the definition of done's check named `smoke`; the init command is the list's approved `init`. A slot with
 * nothing to say answers null and is left out.
 */
import { execFile } from 'node:child_process';
import { fileStateText } from '@cuckcode/agent-runtime';
import type { AgentSession } from '@cuckcode/agent-runtime';
import type { StartContextPart, StartContextSlot } from '@cuckcode/agent-runtime/quality';
import type { Principal } from '../../core/auth/principal.ts';
import type { AppServices } from '../../core/module.ts';
import { moduleRuns } from '../../core/running-modules.ts';
import { dbFileState } from '../acceptance/file-state.ts';
import { acceptanceContext, checkCommandOf, runShell, sessionTreeDir } from '../acceptance/host.ts';
import { acceptanceState, approvedCriteria, readList } from '../acceptance/service.ts';
import { openForCode, type OpenProject } from '../code/workspace.ts';
import { nonAdminsMayWrite } from '../code/writers.ts';
import { probeGitEnv } from '../git/runner.ts';
import { definitionReader } from '../done-definitions/service.ts';
import { callerOf } from '../memory/engine.ts';
import { documentsDb } from '../memory/documents/repo.ts';
import { ProjectDocumentsService } from '../memory/documents/service.ts';
import { missingSections, planDocumentEnded, sectionText } from '../memory/documents/exec-plan.ts';
import { projectIdsFromMembership } from '../memory/project-membership.ts';

/** How long the init or the smoke check may run at a session's start. */
export const SMOKE_TIMEOUT_MS = 5 * 60_000;
/** The id a Claude Code run's starting context is built under (../sessions/claude-context.ts › sessionLike). */
export const CLAUDE_CODE_SESSION = 'claude-code';
/** The line that lets a turn end with the smoke check still red (said in the turn's last message). */
export const SMOKE_WAIVED = /^\s*smoke waived:\s*(\S.{3,})$/im;

export interface SmokeResult {
  readonly command: string;
  readonly exitCode: number | null;
  readonly output: string;
  readonly at: number;
}

export interface SmokeCommands {
  readonly init: string | null;
  readonly smoke: string | null;
  /** The acceptance list's own init or smoke differ from the approved ones (the approved ones run). */
  readonly changed: boolean;
  /** The list has commands nobody approved yet (they are not run). */
  readonly unapproved: boolean;
}

export interface SessionStartFacts {
  readonly dir: string;
  readonly branch: string | null;
  readonly dirty: number | null;
  readonly log: string | null;
  readonly commands: SmokeCommands;
  readonly init: SmokeResult | null;
  readonly smoke: SmokeResult | null;
  /** Nothing was run: a Claude Code run's start (it runs them itself), or the turn was stopped while they ran. */
  readonly notRun: boolean;
}

/** What a session's smoke check started as, and how the end gate has held turns to it. */
export interface SessionSmoke {
  readonly init: SmokeResult | null;
  readonly smoke: SmokeResult | null;
  /** The turn a red start holds (the first that changed files); later turns are not held to it. */
  heldTurn: string | null;
  /** Why it may stay red ("Smoke waived: …"), once said. */
  waived: string | null;
  /** The end gate's one re-run for a turn. */
  rerun: { readonly turnId: string; readonly result: SmokeResult; readonly steps: number } | null;
}

const smokes = new Map<string, SessionSmoke>();
/** The newest result per tree (a Claude Code run in the same folder shows it; it never runs one at its start). */
const byTree = new Map<string, { readonly init: SmokeResult | null; readonly smoke: SmokeResult | null }>();
/** A tree's init, once per tree and command: shared while it runs, kept when it passed, never killed by a stop. */
const inits = new Map<string, Promise<SmokeResult>>();
const MAX_REMEMBERED = 500;

const keyOf = (projectId: string, sessionId: string): string => `${projectId}:${sessionId}`;

const remember = <K, V>(map: Map<K, V>, key: K, value: V): void => {
  map.set(key, value);
  if (map.size > MAX_REMEMBERED) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
};

/** The session's smoke state (null: none ran). */
export const smokeStateOf = (projectId: string, sessionId: string): SessionSmoke | null =>
  smokes.get(keyOf(projectId, sessionId)) ?? null;

/** The smoke check this session started with (null: none ran), for the session-end gate. */
export const startSmokeOf = (projectId: string, sessionId: string): SmokeResult | null =>
  smokeStateOf(projectId, sessionId)?.smoke ?? null;

/** Forgets every remembered smoke check and init (a test's reset). */
export const forgetSmokes = (): void => {
  smokes.clear();
  byTree.clear();
  inits.clear();
};

const tail = (text: string, lines: number): string => text.replace(/\s+$/, '').split('\n').slice(-lines).join('\n');

export const isRed = (smoke: SmokeResult | null): boolean => smoke !== null && smoke.exitCode !== 0;

/** One git probe in `dir` (`neutral`: a project someone who is not an admin may change, ../git/runner.ts › probeGitEnv). */
async function git(dir: string, args: readonly string[], neutral: boolean): Promise<string | null> {
  const env = await probeGitEnv(dir, neutral);
  if (env === null) return null;
  return new Promise((resolve) => {
    execFile('git', ['-C', dir, ...args], { timeout: 10_000, maxBuffer: 1_000_000, env }, (error, stdout) => {
      resolve(error === null ? stdout.trim() : null);
    });
  });
}

const NONE: SmokeCommands = { init: null, smoke: null, changed: false, unapproved: false };

/**
 * The project's init and smoke commands: the acceptance list's APPROVED ones (adopted with the list, changed only by a
 * person's card: an agent editing the file never changes what runs), else the definition of done's `smoke` check.
 */
export async function smokeCommandOf(
  services: AppServices,
  principal: Principal,
  project: OpenProject,
  sessionId: string | null,
): Promise<SmokeCommands> {
  let listed = NONE;
  if (moduleRuns(services, 'acceptance')) {
    const { ctx } = await acceptanceContext(services, principal, project.id, 'read', sessionId);
    const list = await readList(ctx.tree).catch(() => null);
    if (list !== null && list.exists && list.error === null) {
      const { adopted } = await approvedCriteria(ctx, list);
      listed =
        adopted === null
          ? { ...NONE, unapproved: list.file.init !== null || list.file.smoke !== null }
          : {
              init: adopted.init,
              smoke: adopted.smoke,
              changed: adopted.init !== list.file.init || adopted.smoke !== list.file.smoke,
              unapproved: false,
            };
    }
  }
  if (listed.smoke !== null || !moduleRuns(services, 'done-definitions')) return listed;
  const definition = await definitionReader(services)(project.id).catch(() => null);
  const check = definition?.checks.find(
    (candidate) => candidate.id === 'smoke' || (candidate.kind === 'command' && candidate.label === 'smoke'),
  );
  return check === undefined ? listed : { ...listed, smoke: await checkCommandOf(services, project)(check.id) };
}

/** Resolves with `work`'s answer, or null as soon as `signal` fires (the work itself goes on). */
function unlessStopped<T>(work: Promise<T>, signal: AbortSignal): Promise<T | null> {
  if (signal.aborted) return Promise.resolve(null);
  return new Promise((resolve, reject) => {
    const stop = (): void => {
      resolve(null);
    };
    signal.addEventListener('abort', stop, { once: true });
    work.then(
      (value) => {
        signal.removeEventListener('abort', stop);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener('abort', stop);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}

/** A tree's init: run once per tree and command, never stopped midway (a half-written install is worse than a wait). */
function initOf(command: string, dir: string): Promise<SmokeResult> {
  const key = `${dir}\n${command}`;
  const running = inits.get(key);
  if (running !== undefined) return running;
  const started = Date.now();
  const run = runShell(command, dir, new AbortController().signal, SMOKE_TIMEOUT_MS).then((result): SmokeResult => ({
    command,
    exitCode: result.exitCode,
    output: result.output,
    at: started,
  }));
  remember(inits, key, run);
  // A failed init is tried again by the next session; a passing one stands for the tree.
  void run.then((result) => {
    if (result.exitCode !== 0 && inits.get(key) === run) inits.delete(key);
  });
  return run;
}

/** Runs the smoke check, or null when the call was stopped (a stopped run is "not checked", never red). */
async function smokeOf(command: string, dir: string, signal: AbortSignal): Promise<SmokeResult | null> {
  const started = Date.now();
  const result = await runShell(command, dir, signal, SMOKE_TIMEOUT_MS);
  if (signal.aborted) return null;
  return { command, exitCode: result.exitCode, output: result.output, at: started };
}

/**
 * What a session starts from. In-hub, the init and the smoke check run once per session (the init once per tree);
 * a stop while they run leaves them "not run" and they are tried at the next turn. A Claude Code run never runs them
 * here (its start context has seconds, and the person's other sessions share the folder): it is told to run them,
 * with the newest result in its tree when there is one.
 */
export async function sessionStartFacts(
  services: AppServices,
  principal: Principal,
  project: OpenProject,
  session: AgentSession,
  signal: AbortSignal,
): Promise<SessionStartFacts> {
  const claudeCode = session.id === CLAUDE_CODE_SESSION;
  const sessionId = claudeCode ? null : session.id;
  const dir = await sessionTreeDir(services, project, sessionId);
  const neutral = await nonAdminsMayWrite(services.db, project.place);
  const [branch, status, log, commands] = await Promise.all([
    git(dir, ['rev-parse', '--abbrev-ref', 'HEAD'], neutral),
    git(dir, ['status', '--porcelain'], neutral),
    git(dir, ['log', '--oneline', '-10'], neutral),
    smokeCommandOf(services, principal, project, sessionId).catch(() => NONE),
  ]);
  const facts = {
    dir,
    branch,
    dirty: status === null ? null : status.split('\n').filter((line) => line.trim() !== '').length,
    log: log === null || log === '' ? null : log,
    commands,
  };
  if (claudeCode) {
    const last = byTree.get(dir);
    return { ...facts, init: last?.init ?? null, smoke: last?.smoke ?? null, notRun: true };
  }
  const key = keyOf(project.id, session.id);
  const ran = smokes.get(key);
  if (ran !== undefined) return { ...facts, init: ran.init, smoke: ran.smoke, notRun: false };
  const init = commands.init === null ? null : await unlessStopped(initOf(commands.init, dir), signal);
  if (commands.init !== null && init === null) return { ...facts, init: null, smoke: null, notRun: true };
  // A failed init leaves nothing to smoke: the init's failure is the first task.
  let smoke: SmokeResult | null = null;
  if (commands.smoke !== null) {
    smoke = isRed(init) ? init : await smokeOf(commands.smoke, dir, signal);
    if (smoke === null) return { ...facts, init, smoke: null, notRun: true };
  }
  remember(smokes, key, { init, smoke, heldTurn: null, waived: null, rerun: null });
  remember(byTree, dir, { init, smoke });
  return { ...facts, init, smoke, notRun: false };
}

const fence = (text: string): string => `\`\`\`\n${text}\n\`\`\``;

/** The smoke slot's part (pure): a red check first, as the first task. */
export function smokePart(facts: SessionStartFacts): StartContextPart {
  const lines: string[] = [];
  const red = isRed(facts.smoke) || isRed(facts.init);
  const failed = isRed(facts.init) ? facts.init : facts.smoke;
  const waive =
    'If it fails for a reason outside this request (a service that is down, a failure that was there before), say so in your last message on a line `Smoke waived: <why>`.';
  if (red && failed !== null) {
    lines.push(
      `FIRST TASK: \`${failed.command}\` fails (${failed.exitCode === null ? 'it did not finish' : `exit ${String(failed.exitCode)}`}${facts.notRun ? ', the last time it ran in this folder' : ''}). ` +
        `Fix it before any new work, then run it again and show that it passes. ${waive} Its output ends:`,
      fence(tail(failed.output, 30)),
      '',
    );
  } else if (facts.notRun && facts.commands.smoke !== null) {
    const steps = [facts.commands.init, facts.commands.smoke].filter((command): command is string => command !== null);
    lines.push(
      `Before new work, run ${steps.map((command) => `\`${command}\``).join(' then ')} (the project's ${steps.length > 1 ? 'init and smoke check' : 'smoke check'}; not run yet). If it fails, fixing it is the first task. ${waive}`,
      '',
    );
  }
  lines.push(
    `Working in \`${facts.dir}\`${facts.branch === null ? '' : ` on branch \`${facts.branch}\``}` +
      (facts.dirty === null ? '' : ` (${String(facts.dirty)} uncommitted file${facts.dirty === 1 ? '' : 's'})`) +
      '.',
  );
  if (facts.log !== null) lines.push('', 'Recent commits:', fence(facts.log));
  if (facts.init !== null && !isRed(facts.init)) lines.push(`Init: \`${facts.init.command}\` passed.`);
  if (facts.smoke !== null && !red) lines.push(`Smoke check: \`${facts.smoke.command}\` passed.`);
  if (facts.commands.changed)
    lines.push(
      'The acceptance list’s own init or smoke command differs from the approved one: the approved one is the check (change it with propose_acceptance_change).',
    );
  if (facts.commands.unapproved)
    lines.push('The acceptance list names an init or smoke command nobody approved yet: it was not run.');
  return { label: red ? 'First task: the smoke check is red' : 'Session start', text: lines.join('\n') };
}

function documentsOf(services: AppServices, principal: Principal) {
  const orgId = principal.org?.id;
  if (orgId === undefined || !moduleRuns(services, 'memory-documents')) return null;
  return {
    service: new ProjectDocumentsService(documentsDb(services.db), orgId, services.now),
    caller: async () => callerOf(principal, await projectIdsFromMembership(principal, services)),
  };
}

const firstLines = (text: string, max: number): string => {
  const lines = text.trim().split('\n');
  return lines.length <= max ? lines.join('\n') : [...lines.slice(0, max), '…'].join('\n');
};

/** The plan's part (pure): its Progress, else its start; and the ExecPlan sections it lacks while they are kept. */
export function planPart(body: string, version: number, execPlan: boolean): StartContextPart {
  // A plan its status line closes is a record of earlier work (2026-11-29): said so, and nothing is asked of it.
  if (planDocumentEnded(body))
    return {
      label: 'Plan: closed',
      text: `The project's plan (v${String(version)}) is closed or done: it records earlier work and is not the current task. Continue it only if the person asks; it starts:\n${firstLines(body, 8)}`,
    };
  const progress = sectionText(body, 'Progress');
  const lines = [
    progress === null
      ? `The plan (v${String(version)}) has no Progress section yet; it starts:\n${firstLines(body, 15)}`
      : `The plan's Progress (v${String(version)}):\n${firstLines(progress, 25)}`,
  ];
  const missing = execPlan ? missingSections(body) : [];
  if (missing.length > 0)
    lines.push(
      `It lacks the sections ${missing.join(', ')}: add them (update_project_document, kind plan) as the work goes.`,
    );
  return { label: 'Plan: where the work stands', text: lines.join('\n\n') };
}

/** The handoff's part (pure): its Progress and what is still open, else its start. */
export function handoffPart(body: string, version: number): StartContextPart {
  const progress = sectionText(body, 'Progress');
  const open = /###\s+Still open\n([\s\S]*?)(\n###|\n##|$)/.exec(body)?.[1]?.trim() ?? null;
  const parts = [
    progress === null ? firstLines(body, 12) : `Progress:\n${firstLines(progress, 15)}`,
    ...(open === null || open === '- none' ? [] : [`Still open:\n${firstLines(open, 15)}`]),
  ];
  return { label: `Where the last session left off (v${String(version)})`, text: parts.join('\n\n') };
}

/** The acceptance slot's part, or null when the project keeps no list. */
async function acceptancePart(
  services: AppServices,
  principal: Principal,
  session: AgentSession,
): Promise<StartContextPart | null> {
  if (!moduleRuns(services, 'acceptance')) return null;
  const sessionId = session.id === CLAUDE_CODE_SESSION ? null : session.id;
  const { ctx } = await acceptanceContext(services, principal, session.projectId, 'read', sessionId);
  const state = await acceptanceState(ctx);
  if (!state.list.exists) return null;
  if (state.list.error !== null)
    return { label: 'Acceptance list', text: `\`.cuck/acceptance.json\` is not a list: ${state.list.error}` };
  const open = state.items.filter((item) => item.state !== 'passing');
  const { total, passing } = state.counts;
  const lines = [
    `${String(passing)} of ${String(total)} items pass. Flip one only with mark_passing (it runs the item's verify); change the criteria only with propose_acceptance_change; never edit .cuck/acceptance.json or .cuck/spec.md yourself.`,
    ...open.slice(0, 30).map((item) => `- [${item.state}] ${item.id}: ${item.title} (verify: ${item.verify})`),
    ...(open.length > 30 ? [`- and ${String(open.length - 30)} more`] : []),
  ];
  if (state.adopted === null)
    lines.push(
      'Nobody has approved this list yet (it is not as committed): its items count only once a person approves it on the Acceptance panel.',
    );
  if (state.specChanged)
    lines.push('`.cuck/spec.md` was changed since it was approved; the approved copy is the spec (below).');
  if (state.spec !== null) {
    const nonGoals = /#+\s*Non-goals\s*\n([\s\S]*?)(\n#|$)/i.exec(state.spec)?.[1]?.trim();
    const doneWhen = /#+\s*Done when\s*\n([\s\S]*?)(\n#|$)/i.exec(state.spec)?.[1]?.trim();
    if (nonGoals !== undefined && nonGoals !== '')
      lines.push('', `Non-goals (the frozen spec):\n${firstLines(nonGoals, 10)}`);
    if (doneWhen !== undefined && doneWhen !== '') lines.push('', `Done when:\n${firstLines(doneWhen, 10)}`);
  }
  return { label: 'Acceptance list', text: lines.join('\n') };
}

/** HORIZON's starting-context slots for `principal`'s sessions. */
export function sessionStartSlots(services: AppServices, principal: Principal): readonly StartContextSlot[] {
  const project = (projectId: string) => openForCode(services.db, services, principal, projectId, 'read');
  const docs = documentsOf(services, principal);
  const current = async (projectId: string, kind: 'plan' | 'handoff') => {
    if (docs === null) return null;
    const recall = await docs.service.recall(await docs.caller(), { projectId, kinds: [kind], limit: 1 });
    return recall.documents[0] ?? null;
  };
  const ledger = moduleRuns(services, 'acceptance') ? dbFileState(services, principal) : null;
  return [
    {
      id: 'smoke',
      switch: 'sessionStart',
      render: async ({ session, signal }) => {
        const open = await project(session.projectId);
        return smokePart(await sessionStartFacts(services, principal, open, session, signal));
      },
    },
    {
      id: 'plan',
      switch: 'sessionStart',
      render: async ({ session, switches }) => {
        const doc = await current(session.projectId, 'plan');
        return doc === null ? null : planPart(doc.body, doc.version, switches.execPlan);
      },
    },
    {
      id: 'acceptance',
      switch: 'acceptanceList',
      render: ({ session }) => acceptancePart(services, principal, session),
    },
    {
      id: 'handoff',
      switch: 'sessionStart',
      render: async ({ session }) => {
        const doc = await current(session.projectId, 'handoff');
        return doc === null ? null : handoffPart(doc.body, doc.version);
      },
    },
    {
      id: 'fileLedger',
      switch: 'fileStateLedger',
      render: async ({ session }) => {
        if (ledger === null) return null;
        const own = await ledger.of(session.id, session.projectId);
        if (own.length > 0)
          return { label: 'Files this session touched', text: fileStateText(own, { heading: null }) ?? '' };
        const previous = await ledger.previous(session.projectId, session.id);
        if (previous === null || previous.entries.length === 0) return null;
        return {
          label: 'Files the last session touched',
          text: fileStateText(previous.entries, { heading: null }) ?? '',
        };
      },
    },
  ];
}
