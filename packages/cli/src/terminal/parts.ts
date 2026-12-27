/**
 * The coding parts of a reply as terminal widgets (plain functions → styled text, so the terminal UI, its static
 * scrollback and tests share them), in the brand's terminal pen (./glyphs.ts): one row per step — `▪ Read   src/math.ts`,
 * `▪ Ran    pnpm test ✓ 4 passed`, `▪ Ran    pnpm test ✕ 1 failed · the first failure` — a collapsed
 * `∴ Thought for 4 s`, and an edit as `± Edit   <path>  +N −N` over its numbered diff rows (`│ 41 −  …`, each row
 * filled in its addition or deletion tint on a 24-bit terminal). A command and the test run it produced share one row;
 * a tool call and its result share one row. One function per `AGENT_PART_TYPES` kind (src/api/contract/agent-parts.ts)
 * plus the chat parts a coding reply may carry; unknown kinds render nothing.
 */
import type {
  CheckpointPart,
  CommandPart,
  FileEditPart,
  HandBackPart,
  HubApprovalPart,
  HubPublishPart,
  MessagePart,
  PermissionRequestPart,
  PlanPart,
  TestRunPart,
} from '../../../sdk/src/index.ts';
import type { cli } from '../../../../src/copy/en/cli.ts';
import { say } from '../copy.ts';
import type { Painter } from './colors.ts';
import { fit, visibleWidth } from './layout.ts';
import { renderMarkdown } from './markdown.ts';

/** Most diff lines an edit shows; most output lines a command shows. */
export const DIFF_LINES = 40;
export const OUTPUT_LINES = 8;
/** Most failures a test run lists under its row. */
export const FAILURE_LINES = 5;
/** The panel width when the caller does not know the terminal's. */
export const DEFAULT_WIDTH = 80;

type ToolCallPart = Extract<MessagePart, { type: 'tool_call' }>;
type ToolResultPart = Extract<MessagePart, { type: 'tool_result' }>;
type ThinkingPart = Extract<MessagePart, { type: 'thinking' }>;
type Verb = keyof typeof cli.parts.verbs;

const seconds = (ms: number | null): string => ((ms ?? 0) / 1000).toFixed(1);
const firstLine = (text: string): string =>
  text
    .split('\n')
    .find((line) => line.trim() !== '')
    ?.trim() ?? '';

/** Columns a step's verb is padded to, so the subjects of short verbs (Read, Ran, Edit) line up. */
export const VERB_WIDTH = 6;

/** A verb padded to the step column (a longer one keeps its single space). */
const padVerb = (verb: string): string => verb + ' '.repeat(Math.max(0, VERB_WIDTH - visibleWidth(verb)));

/**
 * `▪ Verb   subject result`: the glyph and the verb muted, the subject (a path, a command) in the default ink. `sign`
 * replaces the step glyph (an edit's `±`, in bold).
 */
export function step(painter: Painter, verb: string, subject: string, result = '', sign?: string): string {
  const mark = sign ?? painter.muted(painter.glyphs.step);
  const head = `${mark} ${painter.paint('secondary', subject === '' ? verb : padVerb(verb))}`;
  const body = subject === '' ? head : `${head} ${painter.path(subject)}`;
  return result === '' ? body : `${body} ${result}`;
}

/** How a step went: `✓ text` in the success colour, `✕ text` in the danger (or warning) colour. */
export function okText(painter: Painter, text: string): string {
  return painter.paint('success', `${painter.glyphs.done} ${text}`);
}
export function badText(painter: Painter, text: string, role: 'danger' | 'warning' = 'danger'): string {
  return painter.paint(role, `${painter.glyphs.failed} ${text}`);
}

/** The plan as the agent laid it out: `□` to do, `▪` in progress (bold), `■` done (muted). */
export function renderPlan(part: PlanPart, painter: Painter): string {
  const { todo } = painter.glyphs;
  const lines = part.todos.map((item) =>
    item.status === 'completed'
      ? painter.muted(`${todo.done} ${item.content}`)
      : item.status === 'in_progress'
        ? painter.bold(`${todo.doing} ${item.content}`)
        : `${todo.open} ${item.content}`,
  );
  return [step(painter, say('parts.plan'), ''), ...lines.map((line) => `  ${line}`)].join('\n');
}

/** The one live line a running turn shows for its plan: `▪ Plan 2/3 · Run the tests` (null once all are done). */
export function renderPlanProgress(part: PlanPart, painter: Painter): string | null {
  const done = part.todos.filter((todo) => todo.status === 'completed').length;
  if (part.todos.length === 0 || done === part.todos.length) return null;
  const current = part.todos.find((todo) => todo.status === 'in_progress');
  const counter = say('parts.planProgress', { done, total: part.todos.length });
  const after = current === undefined ? '' : ` · ${current.content}`;
  return `${painter.bold(painter.glyphs.todo.doing)} ${painter.muted(counter + after)}`;
}

/**
 * The diff rows of an edit: `│ 41 −  old line` and `│ 42 +  new line` — the gutter faint, the number muted, the sign
 * in the deletion or addition colour. On a 24-bit terminal each row is filled in its tint (to `width` columns when
 * given) and the line stays in the default ink; below that the line takes its sign's colour instead. The changed
 * lines only, a `⋯` row between hunks, capped at `max`.
 */
export function renderDiff(
  part: Pick<FileEditPart, 'hunks'>,
  painter: Painter,
  max = DIFF_LINES,
  width?: number,
): string[] {
  const rows: { readonly number: number; readonly line: string }[] = [];
  const breaks = new Set<number>();
  for (const hunk of part.hunks) {
    if (rows.length > 0) breaks.add(rows.length);
    let oldLine = hunk.oldStart;
    let newLine = hunk.newStart;
    for (const line of hunk.lines) {
      if (line.startsWith('-')) rows.push({ number: oldLine++, line });
      else if (line.startsWith('+')) rows.push({ number: newLine++, line });
      else {
        oldLine += 1;
        newLine += 1;
      }
    }
  }
  const { glyphs } = painter;
  const digits = Math.max(1, ...rows.map((row) => String(row.number).length));
  const gutter = painter.faint(glyphs.gutter);
  const lines: string[] = [];
  rows.slice(0, max).forEach((row, index) => {
    if (breaks.has(index)) lines.push(`${gutter} ${painter.muted(`${' '.repeat(digits)} ${glyphs.ellipsis}`)}`);
    const kind = row.line.startsWith('+') ? 'add' : 'del';
    const sign = kind === 'add' ? glyphs.plus : glyphs.minus;
    const text = row.line.slice(1).trimStart();
    const number = painter.muted(String(row.number).padStart(digits));
    if (!painter.diffTinted) {
      lines.push(`${gutter} ${number} ${painter.diff(kind, `${sign}  ${text}`)}`);
      return;
    }
    const content = `${gutter} ${number} ${painter.diff(kind, sign)}  ${text}`;
    const filled = width === undefined ? content : fit(content, width);
    lines.push(painter.tint(kind === 'add' ? 'diffAdd' : 'diffDel', filled));
  });
  if (rows.length > max) {
    lines.push(`${gutter} ${painter.muted(say('parts.edit.moreLines', { count: rows.length - max }))}`);
  }
  return lines;
}

export function diffStats(part: Pick<FileEditPart, 'hunks'>): { readonly added: number; readonly removed: number } {
  let added = 0;
  let removed = 0;
  for (const hunk of part.hunks) {
    for (const line of hunk.lines) {
      if (line.startsWith('+')) added += 1;
      else if (line.startsWith('-')) removed += 1;
    }
  }
  return { added, removed };
}

/** An edit: `± Edit   <path>  +N −N` (`· rejected` when it was), then its diff rows, indented under it. */
export function renderFileEdit(part: FileEditPart, painter: Painter, width = DEFAULT_WIDTH): string {
  const stats = diffStats(part);
  const added = painter.paint('success', `${painter.glyphs.plus}${String(stats.added)}`);
  const removed = painter.paint('danger', `${painter.glyphs.minus}${String(stats.removed)}`);
  const status =
    part.status === 'rejected' ? ` ${painter.muted('·')} ${painter.paint('danger', say('parts.edit.rejected'))}` : '';
  const sign = painter.bold(painter.glyphs.edit);
  const head = step(painter, say(`parts.edit.${part.action}`), part.path, ` ${added} ${removed}${status}`, sign);
  const diff = renderDiff(part, painter, DIFF_LINES, Math.max(10, width - 2)).map((line) => `  ${line}`);
  return [head, ...diff].join('\n');
}

function tail(text: string, lines: number): { readonly text: string; readonly hidden: number } {
  const all = text.replace(/\n$/, '').split('\n');
  return { text: all.slice(-lines).join('\n'), hidden: Math.max(0, all.length - lines) };
}

/** A command's output tail under its row, behind a muted bar ('' when there is none). */
function outputTail(output: string, painter: Painter): string {
  if (output.trim() === '') return '';
  const shown = tail(output, OUTPUT_LINES);
  const more = shown.hidden > 0 ? [say('parts.command.moreLines', { count: shown.hidden })] : [];
  const lines = [...more, ...shown.text.split('\n')];
  return `\n${lines.map((line) => `  ${painter.faint(painter.glyphs.gutter)} ${painter.muted(line)}`).join('\n')}`;
}

/** How a test run went, after its command: `✓ 4 passed`, `✕ 1 failed · the first failure's message`. */
function testResult(part: TestRunPart, painter: Painter): string {
  const { summary } = part;
  const skipped =
    summary.skipped > 0 ? ` ${painter.muted(`· ${say('parts.test.skipped', { skipped: summary.skipped })}`)}` : '';
  switch (part.status) {
    case 'running':
      return painter.muted(say('parts.test.running'));
    case 'passed':
      return okText(painter, say('parts.test.passed', { passed: summary.passed })) + skipped;
    case 'failed': {
      const reason = firstLine(part.failures[0]?.message ?? '');
      const why = reason === '' ? '' : ` ${painter.muted(`· ${reason}`)}`;
      return badText(painter, say('parts.test.failed', { failed: summary.failed })) + why + skipped;
    }
    case 'error':
      return badText(painter, say('parts.test.errored'));
    case 'cancelled':
      return badText(painter, say('parts.test.cancelled'), 'warning');
    case 'timed_out':
      return badText(painter, say('parts.test.timedOut'), 'warning');
  }
}

/** The failing tests under a run's row: each one's name and where it failed, muted, capped. */
function testFailures(part: TestRunPart, painter: Painter): string {
  if (part.status !== 'failed' || part.failures.length === 0) return '';
  const lines = part.failures.slice(0, FAILURE_LINES).map((failure) => {
    const where =
      failure.path === null
        ? ''
        : ` · ${say('parts.test.location', { path: failure.path, line: failure.line ?? '?' })}`;
    const name = say('parts.test.failure', { name: failure.fullName });
    return `  ${painter.paint('danger', painter.glyphs.failed)} ${painter.muted(name + where)}`;
  });
  const more = part.failures.length - FAILURE_LINES;
  if (more > 0) lines.push(`  ${painter.muted(say('parts.command.moreLines', { count: more }))}`);
  return `\n${lines.join('\n')}`;
}

export interface CommandContext {
  /** Output of the command running now. */
  readonly liveOutput?: string;
  /** The test run this command produced (drawn in the command's row). */
  readonly test?: TestRunPart | null;
  /** The exact line the host asked about, when it differs from the one the agent named. */
  readonly line?: string;
  /** The command waits for the person's permission. */
  readonly waiting?: boolean;
}

/** A command (and the test run it produced) as one row; a running or failed plain command keeps its output's tail. */
export function renderCommand(part: CommandPart, painter: Painter, context: CommandContext = {}): string {
  const line = context.line ?? part.command;
  const test = context.test ?? null;
  const row = (verb: Verb, result: string) => step(painter, say(`parts.verbs.${verb}`), line, result);
  if (context.waiting === true || part.status === 'pending')
    return row('run', painter.paint('warning', say('parts.command.pending')));
  switch (part.status) {
    case 'running':
      return (
        row('running', painter.muted(say('parts.command.running'))) + outputTail(context.liveOutput ?? '', painter)
      );
    case 'denied':
    case 'cancelled':
    case 'timed_out':
      return row('run', badText(painter, say(`parts.command.${part.status}`), 'warning'));
    case 'succeeded':
    case 'failed':
      break;
  }
  if (test !== null) return row('ran', testResult(test, painter)) + testFailures(test, painter);
  if (part.status === 'succeeded')
    return row('ran', okText(painter, say('parts.command.succeeded', { seconds: seconds(part.durationMs) })));
  const failed = say('parts.command.failed', { code: part.exitCode ?? '?', seconds: seconds(part.durationMs) });
  return row('ran', badText(painter, failed)) + outputTail(part.output, painter);
}

/** A test run with no command of its own: `▪ Tested <command> ✓ 4 passed`. */
export function renderTestRun(part: TestRunPart, painter: Painter): string {
  return step(painter, say('parts.verbs.test'), part.command, testResult(part, painter)) + testFailures(part, painter);
}

/**
 * A checkpoint row; its undo hint names the command as `/help` does (`command`: the person's naming style's alias;
 * the hint said `/checkpoint` while `/help` said `/aftercare`, overnight 2026-11-19).
 */
export function renderCheckpoint(part: CheckpointPart, painter: Painter, command = '/checkpoint'): string {
  const count = part.files.length;
  const what =
    count === 1
      ? say('parts.checkpoint.titleOne', { label: part.label })
      : say('parts.checkpoint.title', { label: part.label, count });
  const after =
    part.restoredAt !== null
      ? painter.paint('warning', say('parts.checkpoint.restored'))
      : painter.muted(say('parts.checkpoint.hint', { name: command, id: part.checkpointId }));
  return `${painter.muted(`${painter.glyphs.step} ${say('parts.verbs.checkpoint')} ${what} ·`)} ${after}`;
}

/** A permission question the server asked (server-hosted sessions), as a row: what, and how it was answered. */
export function renderPermission(part: PermissionRequestPart, painter: Painter): string {
  const answer =
    part.decision === null
      ? painter.paint('warning', say('parts.command.pending'))
      : painter.muted(say(`permission.answered.${part.decision}`, { rule: part.sessionRule }));
  return step(painter, say(`permission.titles.${part.action}`), part.target, `${painter.muted('·')} ${answer}`);
}

/** A command handed back to the person (A2.42): why, the exact command, and what Ctrl+Y and Run do. */
export function renderHandBack(part: HandBackPart, painter: Painter): string {
  const title = painter.bold(say('parts.handBack.title', { kind: say(`parts.handBack.${part.kind}`) }));
  const lines = [title];
  if (part.refusal !== null) {
    lines.push(painter.muted(say('parts.handBack.refusedBy', { rule: part.refusal.ruleId, text: part.refusal.rule })));
  }
  lines.push(`  ${painter.muted('$')} ${part.command}`);
  const state =
    part.status === 'offered'
      ? painter.paint('warning', say('parts.handBack.offered'))
      : part.status === 'running'
        ? painter.muted(say('parts.handBack.running'))
        : part.status === 'expired'
          ? painter.muted(say('parts.handBack.expired'))
          : part.result?.exitCode === null || part.result === null
            ? painter.paint('danger', say('parts.handBack.couldNotRun'))
            : painter.paint(
                part.status === 'succeeded' ? 'success' : 'danger',
                say('parts.handBack.ran', { code: part.result.exitCode }),
              );
  lines.push(`  ${state}`);
  return lines.join('\n');
}

/** Hub API 2.3: a hub card, read only here (the person presses it in the app). */
export function renderHubCard(part: HubApprovalPart | HubPublishPart, painter: Painter): string {
  const values = { title: part.title, org: part.organization.name };
  const title = painter.bold(
    say(part.type === 'hub_approval' ? 'parts.hubCard.approval' : 'parts.hubCard.publish', values),
  );
  const state =
    part.status === 'waiting'
      ? painter.paint('warning', say('parts.hubCard.waiting'))
      : part.status === 'staged'
        ? painter.paint('warning', say('parts.hubCard.staged'))
        : painter.muted(say('parts.hubCard.ended', { status: part.status }));
  return `${title}\n  ${state}`;
}

/** A tool call's input in one short line (its path or command when it has one). */
export function toolInputSummary(input: string): string {
  try {
    const value = JSON.parse(input) as Record<string, unknown>;
    for (const key of ['path', 'command', 'pattern', 'label', 'checkpointId']) {
      const field = value[key];
      if (typeof field === 'string') return field;
    }
  } catch {
    // Not JSON: shown as it is.
  }
  return input.length > 80 ? `${input.slice(0, 79)}…` : input;
}

/** The tool host's tools and the common agent tool names, by the verb their step row says. */
const TOOL_VERBS: Readonly<Record<string, Verb>> = {
  'fs.read': 'read',
  'fs.readImage': 'read',
  read_file: 'read',
  'fs.write': 'write',
  write_file: 'write',
  'fs.edit': 'edit',
  edit_file: 'edit',
  'fs.list': 'list',
  list_files: 'list',
  'fs.glob': 'find',
  glob: 'find',
  'fs.grep': 'search',
  grep: 'search',
  search: 'search',
  'fs.stat': 'inspect',
  'fs.move': 'move',
  'fs.delete': 'delete',
  'cmd.run': 'ran',
  'proc.spawn': 'ran',
  run_command: 'ran',
  'test.run': 'test',
  run_tests: 'test',
  'git.diff': 'git',
  'git.log': 'git',
  'git.commit': 'git',
  'checkpoint.create': 'checkpoint',
  'checkpoint.restore': 'checkpoint',
  'checkpoint.list': 'checkpoint',
  'pty.open': 'terminal',
};

/** Verbs a call says while it has no result yet (a change waiting for its answer must not read as done). */
const ACTIVE_VERBS: Readonly<Partial<Record<Verb, keyof typeof cli.parts.verbsActive>>> = {
  write: 'write',
  edit: 'edit',
  move: 'move',
  delete: 'delete',
  ran: 'ran',
  test: 'test',
};

/**
 * A tool call as its step row: with its result's error when it failed; a command's or a test run's outcome when it
 * ran (a client-hosted `npm test` showed nothing, overnight 2026-11-19); a change with no result yet in its active
 * form ("Editing", not "Edited", while it waits for the person). An unknown tool shows its own name.
 */
export function renderToolCall(part: ToolCallPart, painter: Painter, result: ToolResultPart | null = null): string {
  const verb = TOOL_VERBS[part.name];
  const change = verb === undefined ? undefined : ACTIVE_VERBS[verb];
  // No result yet: under way. Refused or failed: the plain verb ("Edit math.js ✕ …"), never "Edited".
  const label =
    verb === undefined
      ? part.name
      : change === undefined
        ? say(`parts.verbs.${verb}`)
        : result === null
          ? say(`parts.verbsActive.${change}`)
          : result.isError
            ? say(`parts.verbsUndone.${change}`)
            : say(`parts.verbs.${verb}`);
  const outcome =
    result === null
      ? ''
      : result.isError
        ? badText(painter, say('parts.toolError', { output: firstLine(result.output) }))
        : verb === 'ran' || verb === 'test'
          ? ranOutcome(result.output, painter)
          : '';
  return step(painter, label, toolInputSummary(part.input), outcome);
}

const numberOf = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

/**
 * The counts a test runner printed at the end of its output, the last summary line that names any: node --test (TAP
 * `# pass 2` / `# fail 0`, spec `ℹ pass 2`), vitest (`Tests  1 failed | 3 passed (4)`), jest (`Tests: 1 failed, 3
 * passed, 4 total`), pytest (`== 3 passed, 1 failed in 0.1s ==`), mocha (`4 passing`, `1 failing`) and cargo (`test
 * result: ok. 4 passed; 0 failed`). Null when nothing reads as a test summary: a plain command keeps its exit only.
 */
export function testCountsIn(output: string): { readonly passed: number; readonly failed: number } | null {
  const lines = output.replace(/\r\n/g, '\n').split('\n');
  // TAP and node's spec reporter put pass and fail on lines of their own.
  let passed: number | null = null;
  let failed: number | null = null;
  for (const line of lines) {
    const tap = /^\s*(?:#|ℹ)\s+(pass|fail)\s+(\d+)\s*$/u.exec(line);
    if (tap?.[1] === 'pass') passed = Number(tap[2]);
    if (tap?.[1] === 'fail') failed = Number(tap[2]);
  }
  if (passed !== null || failed !== null) return { passed: passed ?? 0, failed: failed ?? 0 };
  const count = (line: string, word: RegExp): number | null => {
    const match = new RegExp(`(\\d+)\\s+${word.source}`, 'u').exec(line);
    return match === null ? null : Number(match[1]);
  };
  for (const line of lines.toReversed()) {
    const summary =
      /^\s*Tests:?\s/u.test(line) ||
      /^\s*=+.*\b(passed|failed)\b.*=+\s*$/u.test(line) ||
      /^\s*\d+ (passed|failed)\b.* in [\d.]+s\s*$/u.test(line) ||
      /^\s*test result:/u.test(line) ||
      /^\s*\d+\s+(passing|failing)\b/u.test(line);
    if (!summary) continue;
    const ok = count(line, /(?:passed|passing)\b/u);
    const bad = count(line, /(?:failed|failing)\b/u);
    if (ok === null && bad === null) continue;
    // Mocha prints passing and failing on two lines: read the one above for the other half.
    const above = lines[lines.lastIndexOf(line) - 1] ?? '';
    return {
      passed: ok ?? count(above, /passing\b/u) ?? 0,
      failed: bad ?? count(above, /failing\b/u) ?? 0,
    };
  }
  return null;
}

/** A finished command's or test run's result as its row's outcome (`✓ 4 passed`, `✕ exit 1 · 0.4s`), else ''. */
function ranOutcome(output: string, painter: Painter): string {
  let value: unknown;
  try {
    value = JSON.parse(output);
  } catch {
    return '';
  }
  if (typeof value !== 'object' || value === null) return '';
  const record = value as Record<string, unknown>;
  const summary = record['summary'];
  if (typeof summary === 'object' && summary !== null) {
    const failed = numberOf((summary as Record<string, unknown>)['failed']) ?? 0;
    const passed = numberOf((summary as Record<string, unknown>)['passed']) ?? 0;
    return failed > 0
      ? badText(painter, say('parts.test.failed', { failed }))
      : okText(painter, say('parts.test.passed', { passed }));
  }
  if (!('exitCode' in record)) return '';
  const code = numberOf(record['exitCode']);
  const time = seconds(numberOf(record['durationMs']));
  const text = [record['stderr'], record['stdout']].filter((field) => typeof field === 'string').join('\n');
  // A test runner run as a command (`npm test`): its counts, as a test run's row says them (the mock's `✓ 4 passed`).
  const counts = testCountsIn([record['stdout'], record['stderr']].filter((f) => typeof f === 'string').join('\n'));
  if (counts !== null && code === 0 && counts.failed === 0) {
    return `${okText(painter, say('parts.test.passed', { passed: counts.passed }))} ${painter.muted(`· ${say('parts.command.after', { seconds: time })}`)}`;
  }
  if (counts !== null && counts.failed > 0) {
    const after = painter.muted(`· ${say('parts.command.afterFailed', { code: code ?? '?', seconds: time })}`);
    return `${badText(painter, say('parts.test.failed', { failed: counts.failed }))} ${after}${outputTail(text, painter)}`;
  }
  if (code === 0) return okText(painter, say('parts.command.succeeded', { seconds: time }));
  const failed = badText(painter, say('parts.command.failed', { code: code ?? '?', seconds: time }));
  return failed + outputTail(text, painter);
}

/** Thinking, collapsed: `∴ Thought for 4 s` once it is done, `∴ Thinking…` while it goes on. */
export function renderThinking(part: ThinkingPart, painter: Painter): string {
  const label =
    part.durationMs === undefined
      ? say('parts.thinking')
      : say('parts.thought', { seconds: Math.max(1, Math.round(part.durationMs / 1000)) });
  return painter.muted(`${painter.glyphs.thinking} ${label}`);
}

export interface PartContext extends CommandContext {
  /** Columns a panel (an edit) spans. */
  readonly width?: number;
  /** A tool call's result (drawn in the call's row). */
  readonly result?: ToolResultPart | null;
  /** Drawn by another part's row (a test run under its command, a result under its call): nothing of its own. */
  readonly merged?: boolean;
  /** The checkpoint command in the person's naming style, for a checkpoint's undo hint. */
  readonly checkpointCommand?: string;
}

/** One part as text ('' for kinds the terminal does not show, and for a part another one's row already shows). */
export function renderPart(part: MessagePart, painter: Painter, context: PartContext = {}): string {
  if (context.merged === true) return '';
  switch (part.type) {
    case 'plan':
      return renderPlan(part, painter);
    case 'file_edit':
      return renderFileEdit(part, painter, context.width);
    case 'command':
      return renderCommand(part, painter, context);
    case 'test_run':
      return renderTestRun(part, painter);
    case 'checkpoint':
      return renderCheckpoint(part, painter, context.checkpointCommand);
    case 'permission_request':
      return renderPermission(part, painter);
    case 'hand_back':
      return renderHandBack(part, painter);
    case 'hub_approval':
    case 'hub_publish':
      return renderHubCard(part, painter);
    case 'tool_call':
      return renderToolCall(part, painter, context.result ?? null);
    case 'tool_result':
      return part.isError
        ? `${painter.muted(painter.glyphs.step)} ${badText(painter, say('parts.toolError', { output: firstLine(part.output) }))}`
        : '';
    case 'thinking':
      return renderThinking(part, painter);
    case 'text':
      return renderMarkdown(part.text, painter);
    case 'citation':
      return step(painter, say('parts.verbs.source'), part.url, painter.muted(part.title));
    // A message the person sent while the reply ran, where the agent read it (the rest show nothing here).
    case 'steer':
      return part.status === 'delivered' ? step(painter, say('parts.verbs.steer'), '', firstLine(part.text)) : '';
    // A message another of the person's chats sent this one: who sent it, and its first line (another agent's words).
    case 'peer_message':
      return step(painter, say('parts.verbs.peerMessage'), part.fromTitle, painter.muted(firstLine(part.text)));
    default:
      return '';
  }
}
