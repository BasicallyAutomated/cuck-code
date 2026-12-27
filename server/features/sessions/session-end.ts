/**
 * A session's end, mechanically (round two, HORIZON, A5.46; docs/architecture/long-horizon.md): the `session-end` stop
 * gate (switch `sessionEnd`), asked after the definition of done, the reviewer and the hygiene checks
 * (packages/agent-runtime/src/quality › STOP_GATE_ORDER). It looks only at a turn that CHANGED files, and sends it back
 * (at most three times, then "not done") when:
 *
 *  - **the smoke check is still red**: the session started red (./session-start.ts), this is the first turn that
 *    changed files, and a re-run now (one per turn) still fails. A turn that says why it stays red (a line
 *    `Smoke waived: <why>`) waives it for the session; later turns are never held to it;
 *  - **nothing checked the change**: no test, typecheck, build or verify ran after the turn's last edit (the progress
 *    note's evidence is a command and its output, never a claim). A turn that changed only docs, or says why it
 *    cannot be checked (a line `Not checked: <why>`), passes;
 *  - **scratch files are left**: untracked files the turn made that read as scratch (`*.log`, `*.orig`, `*.bak`,
 *    `~`, under `tmp/` or `scratch/`; also a shell redirect's target) are still there, unless the turn says why they
 *    stay (`Scratch kept: <why>`);
 *  - **the acceptance list was edited by hand** (switch `acceptanceList`): `.cuck/acceptance.json` or `.cuck/spec.md`
 *    (by a file tool or a command naming it) differs from what it should hold (the server's last write, else the
 *    committed copy): it is PUT BACK, and the turn is told to use the cards;
 *  - **the plan's Progress was not updated** (switch `execPlan`): the project keeps a plan that is still OPEN, and the
 *    turn did not write its Progress (the plan's or the handoff's). A plan document whose status line says it is closed
 *    or done never asks (2026-11-29: a finished plan kept sending back every turn of the next feature).
 *
 * Every escape a message offers is one the gate accepts. The checks are pure (`sessionEndVerdict` over
 * `SessionEndFacts`); the gate gathers the facts. The commit half of the
 * program's session end is the session's checkpoint (the server takes one per turn) until a project lets its agent
 * commit on its own.
 */
import { execFile } from 'node:child_process';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { bareToolName, fileStateOfSteps } from '@cuckcode/agent-runtime';
import { PASS, type StopGateInput, type StopGatePort, type StopVerdict } from '@cuckcode/agent-runtime/quality';
import type { Step } from '@cuckcode/agent-runtime';
import type { Principal } from '../../core/auth/principal.ts';
import type { AppServices } from '../../core/module.ts';
import { moduleRuns } from '../../core/running-modules.ts';
import { acceptanceContext, runShell, sessionTreeDir } from '../acceptance/host.ts';
import { restoreGuarded } from '../acceptance/service.ts';
import { openForCode } from '../code/workspace.ts';
import { nonAdminsMayWrite } from '../code/writers.ts';
import { probeGitEnv } from '../git/runner.ts';
import { hasProgress, planDocumentEnded } from '../memory/documents/exec-plan.ts';
import { callerOf } from '../memory/engine.ts';
import { documentsDb } from '../memory/documents/repo.ts';
import { ProjectDocumentsService } from '../memory/documents/service.ts';
import { projectIdsFromMembership } from '../memory/project-membership.ts';
import { projectSwitches } from '../quality/wiring.ts';
import { testsFirstChecksAtTurnEnd } from '../tests-first/access.ts';
import {
  CLAUDE_CODE_SESSION,
  isRed,
  SMOKE_TIMEOUT_MS,
  SMOKE_WAIVED,
  smokeStateOf,
  type SmokeResult,
} from './session-start.ts';

/** Tools whose run is a check by itself (bare names: a Claude Code run calls them `mcp__<server>__<name>`). */
const CHECK_TOOLS = /^(run_tests|get_test_job|start_test_run|start_test_matrix|mark_passing|verify_task|finish_task)$/;
const SHELL_TOOLS = /^(run_command|Bash)$/;
/** A tool step that changes files. */
const EDIT_TOOLS =
  /^(write_file|edit_file|edit_notebook|apply_patch|delete_file|move_file|Write|Edit|MultiEdit|NotebookEdit)$/;
/** A command (its head word) that checks a change by itself. */
const CHECK_HEAD =
  /^(vitest|jest|mocha|ava|pytest|tsc|eslint|ruff|mypy|pyright|tox|nox|make|gradle|gradlew|mvn|ctest|rspec|phpunit|playwright|biome|shellcheck|clippy)$/i;
/** A runner whose sub-command (or package script) decides: `pnpm test:unit`, `go test`, `cargo build`. */
const RUNNERS = /^(npm|pnpm|yarn|bun|npx|deno|uv|poetry|pipenv|go|dotnet|swift|mix|nx|turbo|cargo|bundle|rake|just)$/i;
/** A runner's sub-command or a script name that checks. */
export const CHECK_SCRIPT =
  /^(test|tests|vitest|jest|typecheck|tsc|lint|eslint|check|verify|build|pytest|mypy|ruff|vet|clippy|nextest|ci)([:._-].*)?$/i;
/** Words to step over before the head: env assignments and wrappers. */
const WRAPPERS = /^(env|time|nice|sudo|command|exec|timeout|xvfb-run)$/;
/** A runner's own words before its sub-command. */
const RUNNER_WORDS = /^(run|exec|x|dlx|-m)$/;
const RUNNER_FLAG_WITH_VALUE = /^(-C|--dir|--filter|-F|--cwd|--prefix|-w|--workspace|-p|--package|--project)$/;
/** A file the end gate treats as docs (a change to only these needs no check). */
export const DOC_FILE =
  /\.(md|mdx|markdown|txt|rst|adoc)$|(^|\/)(LICENSE|NOTICE|AUTHORS|CHANGELOG|README)[^/]*$|(^|\/)docs\//i;
/** A name that reads as scratch left behind: by its ending, or a scratch folder. Never a prefix of a name. */
export const SCRATCH_FILE = /\.(log|orig|rej|bak|swp|swo|tmp)$|~$|(^|\/)(tmp|temp|scratch)\//i;
export const GUARDED_FILES = ['.cuck/acceptance.json', '.cuck/spec.md'] as const;
export const NOT_CHECKED = /^\s*not checked:\s*(\S.{3,})$/im;
export const SCRATCH_KEPT = /^\s*scratch kept:\s*(\S.{3,})$/im;

const commandOf = (input: unknown): string | null => {
  if (typeof input !== 'object' || input === null) return null;
  const value = (input as Readonly<Record<string, unknown>>)['command'];
  return typeof value === 'string' ? value : null;
};

const wordsOf = (part: string): string[] =>
  [...part.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3] ?? '');

/** A tool whose next word, alone, makes it a check: `astro check`, `npx nuxi typecheck`, `deno lint`. */
const CHECK_VERB = /^(check|typecheck|lint|test)$/i;
/** An interpreter or shell that runs (or, with its syntax flag, parses) the script it names. */
const SCRIPT_RUNNERS = /^(node|tsx|ts-node|bun|deno|python|python3|bash|sh|zsh|ruby|php|perl)$/;
/** Each interpreter's parse-only flag: `node --check a.mjs`, `bash -n x.sh`, `ruby -c a.rb`, `php -l a.php`. */
const SYNTAX_FLAGS: Readonly<Record<string, RegExp>> = {
  node: /^(--check|-c)$/,
  bash: /^-n$/,
  sh: /^-n$/,
  zsh: /^-n$/,
  ruby: /^-c$/,
  perl: /^-c$/,
  php: /^-l$/,
};

/**
 * Whether one simple command (no `&&`) runs a check: its head word decides, never a word anywhere in it. `changed`
 * (the files the turn edited) also counts a command that runs or parses one of them (`node scripts/build.mjs`,
 * `node --check scripts/build.mjs`): in a project with no tests or typecheck that is the change's own check
 * (2026-11-29, a local Qwen sent back three times for `node --check` and `npm run preview:build`, neither a "check").
 */
function partChecks(input: readonly string[], changed: ReadonlySet<string> = new Set()): boolean {
  let words = [...input];
  while (words.length > 0) {
    const first = words[0] ?? '';
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(first) || WRAPPERS.test(first) || /^\d+[smh]?$/.test(first)) {
      words = words.slice(1);
      continue;
    }
    // A gated run (`heavy … -- <command>`): the command after `--`.
    if (/^(heavy|rheavy)$/.test(path.basename(first))) {
      const at = words.indexOf('--');
      words = at === -1 ? [] : words.slice(at + 1);
      continue;
    }
    break;
  }
  const head = path.basename(words[0] ?? '');
  if (head === '') return false;
  if (CHECK_HEAD.test(head)) return true;
  // `astro check`, `svelte-check`-style tools: a tool followed by a check verb.
  if (/^(astro|svelte-kit|nuxi|ng|vue-tsc|svelte-check|deno|bun)$/.test(head) && CHECK_VERB.test(words[1] ?? ''))
    return true;
  if (/^(svelte-check|vue-tsc)$/.test(head)) return true;
  // `./verify-x.sh`, `scripts/check.ts`, `tsx verify-sessions.ts`: a script named for a check.
  if (/^(verify|check|test)[\w.-]*\.(sh|ts|mts|js|mjs|py)$/i.test(head)) return true;
  // A changed file run as itself (`./scripts/build.sh`).
  if (changed.has(normalPath(words[0] ?? ''))) return true;
  if (SCRIPT_RUNNERS.test(head)) {
    const rest = words.slice(1);
    const script = rest.find((word) => !word.startsWith('-'));
    // It parses or runs a file the turn changed.
    if (script !== undefined && changed.has(normalPath(script))) return true;
    // It parses a file (a file name, never an inline program).
    const syntax = SYNTAX_FLAGS[head];
    if (
      syntax !== undefined &&
      rest.some((word) => syntax.test(word)) &&
      script !== undefined &&
      /^[\w./-]+\.\w+$/.test(script)
    )
      return true;
  }
  if (/^(node|tsx|ts-node|python|python3)$/.test(head)) {
    const rest = words.slice(1);
    if (rest.includes('--test')) return true;
    const module = rest[rest.indexOf('-m') + 1];
    if (rest.includes('-m') && module !== undefined)
      return CHECK_SCRIPT.test(module) || /^(unittest|pytest|py_compile|compileall)$/.test(module);
    const script = rest.find((word) => !word.startsWith('-'));
    return script !== undefined && /(^|\/)(verify|check|test)[^/]*$|\.test\.[cm]?[jt]s$/i.test(script);
  }
  if (RUNNERS.test(head)) {
    let rest = words.slice(1);
    while (rest.length > 0) {
      const word = rest[0] ?? '';
      if (RUNNER_FLAG_WITH_VALUE.test(word)) rest = rest.slice(2);
      else if (word.startsWith('-') || RUNNER_WORDS.test(word)) rest = rest.slice(1);
      else break;
    }
    const sub = rest[0];
    if (sub === undefined) return false;
    // `npx astro check`: the tool the runner starts, then its check verb.
    const managesPackages = /^(add|install|i|remove|rm|uninstall|update|up|upgrade|link|create|init)$/i.test(sub);
    return CHECK_SCRIPT.test(sub) || CHECK_HEAD.test(sub) || (!managesPackages && CHECK_VERB.test(rest[1] ?? ''));
  }
  return false;
}

/** A path as the turn's edits name it: no leading `./`. */
const normalPath = (file: string): string => file.replace(/^\.\//, '');

/**
 * Whether a shell command runs a check (any of its `&&`, `;` or `|` parts); `changed`, the files the turn edited,
 * also counts running or parsing one of them.
 */
export function commandChecks(command: string, changed: ReadonlySet<string> = new Set()): boolean {
  return command.split(/&&|\|\||;|\|/).some((part) => partChecks(wordsOf(part.trim()), changed));
}

/** Whether `step` checked the change: a check tool that ran (a failing run is a check too), or a checking command. */
export function isCheckStep(step: Step, changed: ReadonlySet<string> = new Set()): boolean {
  if (step.kind !== 'tool' || (!step.outcome.ok && step.outcome.reason === 'refused')) return false;
  const name = bareToolName(step.call.name);
  if (CHECK_TOOLS.test(name)) return true;
  if (!SHELL_TOOLS.test(name)) return false;
  const command = commandOf(step.call.input);
  return command !== null && commandChecks(command, changed);
}

/** The files the turn's file tools edited (`path` or `file_path`), as they name them. */
const editedFiles = (steps: readonly Step[]): ReadonlySet<string> =>
  new Set(
    steps.flatMap((step) => {
      if (!isEditStep(step) || step.kind !== 'tool') return [];
      const input = step.call.input;
      if (typeof input !== 'object' || input === null) return [];
      const record = input as Readonly<Record<string, unknown>>;
      const file = record['path'] ?? record['file_path'];
      return typeof file === 'string' ? [normalPath(file)] : [];
    }),
  );

/** A file tool's successful edit (a shell command that writes files is no edit here: a check may follow anything). */
const isEditStep = (step: Step): boolean =>
  step.kind === 'tool' && step.outcome.ok && EDIT_TOOLS.test(bareToolName(step.call.name));

/** Whether a check ran after the turn's last edit (a turn whose edits came only from shell commands: any check). */
export function checkedAfterLastEdit(steps: readonly Step[]): boolean {
  let lastEdit = -1;
  steps.forEach((step, at) => {
    if (isEditStep(step)) lastEdit = at;
  });
  const changed = editedFiles(steps);
  return steps.some((step, at) => at > lastEdit && isCheckStep(step, changed));
}

/** The shell commands the turn ran (successful or not). */
const shellCommands = (steps: readonly Step[]): readonly string[] =>
  steps.flatMap((step) => {
    if (step.kind !== 'tool' || !SHELL_TOOLS.test(bareToolName(step.call.name))) return [];
    const command = commandOf(step.call.input);
    return command === null ? [] : [command];
  });

/** The files a shell command redirects into (`> out.log`, `2>> err.txt`, `&> all.log`). */
export function redirectTargets(command: string): readonly string[] {
  return [...command.matchAll(/(?:^|[^<>&\d])(?:\d|&)?>{1,2}\s*([^\s|&;<>()]+)/g)]
    .map((match) => match[1] ?? '')
    .filter((target) => target !== '' && !target.startsWith('&') && !target.startsWith('/dev/'));
}

/**
 * The files the turn may have left as scratch (before checking they are still there and untracked): what it changed,
 * what its file tools created, and what its commands redirected into, that read as scratch.
 */
export function scratchCandidates(
  steps: readonly Step[],
  turnId: string,
  changedPaths: readonly string[],
): readonly string[] {
  const entries = fileStateOfSteps(steps, turnId);
  const created = entries.filter((entry) => entry.op === 'created').map((entry) => entry.path);
  const redirected = shellCommands(steps).flatMap(redirectTargets);
  const normal = (file: string): string => file.replace(/^\.\//, '');
  return [...new Set([...changedPaths, ...created, ...redirected].map(normal))].filter((file) =>
    SCRATCH_FILE.test(file),
  );
}

/** The untracked files of a tree (null: no git there, or no safe way to ask: ../git/runner.ts › probeGitEnv). */
async function untrackedOf(dir: string, neutral: boolean): Promise<ReadonlySet<string> | null> {
  const env = await probeGitEnv(dir, neutral);
  if (env === null) return null;
  return new Promise((resolve) => {
    execFile(
      'git',
      ['-C', dir, 'status', '--porcelain', '--untracked-files=all'],
      { timeout: 10_000, maxBuffer: 4_000_000, env },
      (error, stdout) => {
        if (error !== null) {
          resolve(null);
          return;
        }
        const out = new Set<string>();
        for (const line of stdout.split('\n')) if (line.startsWith('?? ')) out.add(line.slice(3).replace(/^"|"$/g, ''));
        resolve(out);
      },
    );
  });
}

/**
 * The candidates still there and not tracked (no git: still there). `neutral`: the project is one someone who is not
 * an admin may change (accounts phase 5): git runs nothing of the repository's.
 */
export async function scratchLeft(
  dir: string,
  candidates: readonly string[],
  neutral = false,
): Promise<readonly string[]> {
  if (candidates.length === 0) return [];
  const untracked = await untrackedOf(dir, neutral);
  if (untracked !== null) return candidates.filter((file) => untracked.has(file));
  const there = await Promise.all(
    candidates.map((file) =>
      stat(path.resolve(dir, file)).then(
        () => true,
        () => false,
      ),
    ),
  );
  return candidates.filter((_, at) => there[at] === true);
}

/** Whether the turn touched a guarded file: a file tool's change, or a command naming it (`sed -i … spec.md`). */
export function touchedGuarded(steps: readonly Step[], changedPaths: readonly string[]): boolean {
  if (changedPaths.some((file) => (GUARDED_FILES as readonly string[]).includes(file.replace(/^\.\//, ''))))
    return true;
  return shellCommands(steps).some((command) => /acceptance\.json|\.cuck\/spec\.md|\.cuck\b/.test(command));
}

/** Whether the turn wrote a plan or handoff with a Progress section. */
export function wroteProgress(steps: readonly Step[]): boolean {
  return steps.some((step) => {
    if (step.kind !== 'tool' || !step.outcome.ok || bareToolName(step.call.name) !== 'update_project_document')
      return false;
    const input = step.call.input as Readonly<Record<string, unknown>> | null;
    const kind = input?.['kind'];
    const body = input?.['body'];
    return (kind === 'plan' || kind === 'handoff') && typeof body === 'string' && hasProgress(body);
  });
}

/** Whether the project's plan (its current plan document, recalled) is one the turn is held to: kept and still open. */
export const planKeptFrom = (documents: readonly { readonly body: string }[]): boolean =>
  documents.some((doc) => !planDocumentEnded(doc.body));

/** The reason a turn gave on a `<Label>: <why>` line of its last message, or null. */
export const statedReason = (text: string, line: RegExp): string | null => line.exec(text)?.[1]?.trim() ?? null;

export interface SessionEndFacts {
  readonly changedPaths: readonly string[];
  /** The smoke check now, when this turn is held to a red start (null: it is not, or there is none). */
  readonly smokeNow: SmokeResult | null;
  readonly checked: boolean;
  /** Why the change cannot be checked, as the turn said it (`Not checked: …`), or null. */
  readonly notChecked: string | null;
  readonly scratch: readonly string[];
  /** Why the scratch files stay (`Scratch kept: …`), or null. */
  readonly scratchKept: string | null;
  /** Guarded files that were edited by hand and put back. */
  readonly restored: readonly string[];
  /** Switch `execPlan` on and the project has a plan that is still open (`planKeptFrom`). */
  readonly planKept: boolean;
  readonly progressWritten: boolean;
}

const tail = (text: string, lines: number): string => text.replace(/\s+$/, '').split('\n').slice(-lines).join('\n');

/** The gate's verdict (pure). */
export function sessionEndVerdict(facts: SessionEndFacts): StopVerdict {
  if (facts.changedPaths.length === 0) return PASS;
  const failing: { readonly check: string; readonly say: string }[] = [];
  if (facts.smokeNow !== null && isRed(facts.smokeNow))
    failing.push({
      check: 'smoke check red',
      say: `The smoke check \`${facts.smokeNow.command}\` still fails (${facts.smokeNow.exitCode === null ? 'it did not finish' : `exit ${String(facts.smokeNow.exitCode)}`}); fixing it was the first task. If it fails for a reason outside this request, end your message with a line \`Smoke waived: <why>\`. Its output ends:\n\`\`\`\n${tail(facts.smokeNow.output, 20)}\n\`\`\``,
    });
  const docsOnly = facts.changedPaths.every(
    (file) => DOC_FILE.test(file) && !(GUARDED_FILES as readonly string[]).includes(file),
  );
  if (!facts.checked && !docsOnly && facts.notChecked === null)
    failing.push({
      check: 'no check after the last edit',
      say: 'You changed files but ran nothing that checks them since your last edit. Run the change’s own check (its tests, a typecheck of the touched code) and show the output; if it truly cannot be checked, end your message with a line `Not checked: <why>`.',
    });
  if (facts.scratch.length > 0 && facts.scratchKept === null)
    failing.push({
      check: 'scratch files left',
      say: `These files you made look like scratch: ${facts.scratch.map((file) => `\`${file}\``).join(', ')}. Remove them, or end your message with a line \`Scratch kept: <why>\`.`,
    });
  if (facts.restored.length > 0)
    failing.push({
      check: 'acceptance list edited',
      say: `You edited ${facts.restored.map((file) => `\`${file}\``).join(' and ')} directly; it was put back as it was. Items pass only through mark_passing, and criteria change only through propose_acceptance_change (a person decides).`,
    });
  if (facts.planKept && !facts.progressWritten)
    failing.push({
      check: 'plan progress not updated',
      say: 'Update the plan’s Progress (update_project_document, kind plan): what this turn finished, with the command and output that proved it, and what remains.',
    });
  if (failing.length === 0) return PASS;
  return {
    verdict: 'return',
    check: failing.map((entry) => entry.check).join(', '),
    message: ['Before this turn ends:', ...failing.map((entry) => `- ${entry.say}`)].join('\n'),
  };
}

/**
 * The smoke result this turn is held to, or null: only a session that started red, only its first turn that changes
 * files, never once waived; one re-run per turn (a returned turn reuses it).
 */
async function smokeFor(input: StopGateInput, dir: () => Promise<string>): Promise<SmokeResult | null> {
  const state = smokeStateOf(input.session.projectId, input.session.id);
  if (state === null || !isRed(state.smoke) || state.smoke === null || state.waived !== null) return null;
  const waived = statedReason(input.lastText, SMOKE_WAIVED);
  if (waived !== null) {
    state.waived = waived;
    return null;
  }
  state.heldTurn ??= input.turnId;
  if (state.heldTurn !== input.turnId) return null;
  const last = state.rerun;
  // One re-run per turn: a returned turn re-runs only when it changed something since (a step that edits or runs).
  if (last?.turnId === input.turnId) {
    const since = input.steps.slice(last.steps);
    if (!since.some((step) => step.kind === 'tool' && step.decision !== 'read')) return last.result;
  }
  const started = Date.now();
  const again = await runShell(state.smoke.command, await dir(), input.signal, SMOKE_TIMEOUT_MS);
  if (input.signal.aborted) return null;
  const result: SmokeResult = {
    command: state.smoke.command,
    exitCode: again.exitCode,
    output: again.output,
    at: started,
  };
  state.rerun = { turnId: input.turnId, result, steps: input.steps.length };
  return result;
}

/** The gate for `principal`'s sessions. */
export function sessionEndGate(services: AppServices, principal: Principal): StopGatePort {
  const orgId = principal.org?.id;
  return {
    id: 'session-end',
    switch: 'sessionEnd',
    async atStop(input: StopGateInput) {
      if (input.changedPaths.length === 0) return PASS;
      const { session } = input;
      const sessionId = session.id === CLAUDE_CODE_SESSION ? null : session.id;
      const switches = await projectSwitches(
        services,
        principal,
        session.projectId,
        ...(sessionId === null ? [] : [sessionId]),
      );
      let treeDir: string | null = null;
      // Whether someone who is not an admin may change the project (accounts phase 5: git probes there run nothing of
      // the repository's); read with the tree.
      let neutral = true;
      const dir = async (): Promise<string> => {
        if (treeDir === null) {
          const project = await openForCode(services.db, services, principal, session.projectId, 'read');
          neutral = await nonAdminsMayWrite(services.db, project.place);
          treeDir = await sessionTreeDir(services, project, sessionId);
        }
        return treeDir;
      };
      const smokeNow = await smokeFor(input, dir);
      let planKept = false;
      if (switches.execPlan && orgId !== undefined && moduleRuns(services, 'memory-documents')) {
        const service = new ProjectDocumentsService(documentsDb(services.db), orgId, services.now);
        const caller = callerOf(principal, await projectIdsFromMembership(principal, services));
        const recall = await service.recall(caller, { projectId: session.projectId, kinds: ['plan'], limit: 1 });
        planKept = planKeptFrom(recall.documents);
      }
      let restored: readonly string[] = [];
      if (
        switches.acceptanceList &&
        moduleRuns(services, 'acceptance') &&
        touchedGuarded(input.steps, input.changedPaths)
      ) {
        const { ctx } = await acceptanceContext(services, principal, session.projectId, 'read', sessionId);
        restored = await restoreGuarded(ctx);
      }
      const candidates = scratchCandidates(input.steps, input.turnId, input.changedPaths);
      const scratch = candidates.length === 0 ? [] : await scratchLeft(await dir(), candidates, neutral);
      const notChecked = statedReason(input.lastText, NOT_CHECKED);
      const scratchKept = statedReason(input.lastText, SCRATCH_KEPT);
      const waived = smokeStateOf(session.projectId, session.id)?.waived ?? null;
      for (const [what, why] of [
        ['not checked', notChecked],
        ['scratch kept', scratchKept],
        ['smoke waived', waived],
      ] as const)
        if (why !== null)
          services.log.info(
            { sessionId: session.id, turnId: input.turnId, why },
            `session-end: ${what} (the turn said why)`,
          );
      return sessionEndVerdict({
        changedPaths: input.changedPaths,
        smokeNow,
        // Tests-first on: the app runs the session's tests itself when the turn ends (../tests-first/access.ts).
        checked:
          checkedAfterLastEdit(input.steps) ||
          (sessionId !== null && (await testsFirstChecksAtTurnEnd(services, principal, sessionId))),
        notChecked,
        scratch,
        scratchKept,
        restored,
        planKept,
        progressWritten: wroteProgress(input.steps),
      });
    },
  };
}
