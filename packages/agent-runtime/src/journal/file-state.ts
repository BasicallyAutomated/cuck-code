/**
 * The file-state ledger (round two, HORIZON, A5.46; docs/architecture/long-horizon.md): which files a session
 * created, modified, examined or deleted, each with WHY (the words of the round the call was made in), kept OUTSIDE
 * every summary. Compression studies found every summariser worst at file tracking; this list is the part a handoff,
 * a compaction and the next session's start must never lose.
 *
 *   fileStateEntriesOf(event)  one finished tool step → its entries (pure): this app's tools and Claude Code's
 *   foldFileState(entries)     the session's ledger: one row per path, the strongest op wins, the newest why kept
 *   fileStateText(entries)     the ledger as a short Markdown list (created, modified, deleted, then examined)
 *   memoryFileState()          a bounded in-memory `FileStatePort` (the runtime's own: a host persists it instead)
 *   fileStateOfSteps(steps)    the same entries from a saved turn's steps (a relayed Claude Code turn, a transcript);
 *                              `seen` names the files the session already knew (a rewrite of one is `modified`)
 *
 * Ops: an edit tool's paths are `modified`; a whole-file write to a path the ledger has not seen is `created`
 * (an agent reads a file before it rewrites it, so an unseen write is almost always a new file); a read is
 * `examined`; a delete is `deleted`; `mv`, `git mv`, `rm` and `cp` in a shell command are read from its text (a
 * moved file is `deleted` at its old path and `created` at its new one). A failed call records nothing.
 */
import type { FileStateEntry, FileStateEvent, FileStateOp, FileStatePort } from '../quality/ports.ts';
import type { Step } from '../types.ts';

/** How long one `why` may be (the round's first sentence, trimmed). */
export const MAX_WHY = 160;
/** Rows a snapshot keeps per session (the oldest examined rows go first). */
export const MAX_LEDGER_ROWS = 400;

const READ_TOOLS = /^(read_file|read_notebook|Read|NotebookRead)$/;
const WRITE_TOOLS = /^(write_file|create_file|Write)$/;
const EDIT_TOOLS = /^(edit_file|edit_notebook|apply_patch|Edit|MultiEdit|NotebookEdit)$/;
const DELETE_TOOLS = /^(delete_file|remove_file)$/;
const MOVE_TOOLS = /^(move_file|rename_file)$/;
const SHELL_TOOLS = /^(run_command|Bash)$/;

/** The step's stated intent, cut to one short sentence. */
export function whyOf(intent: string): string {
  const flat = intent.replace(/\s+/g, ' ').trim();
  if (flat === '') return '';
  const sentence = /^(.{8,}?[.!?])(\s|$)/.exec(flat)?.[1] ?? flat;
  return sentence.length <= MAX_WHY ? sentence : `${sentence.slice(0, MAX_WHY - 1).trimEnd()}…`;
}

const stringField = (input: unknown, ...keys: readonly string[]): string | null => {
  if (typeof input !== 'object' || input === null) return null;
  const record = input as Readonly<Record<string, unknown>>;
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'string' && value !== '') return value;
  }
  return null;
};

/** Splits a shell command into words (quotes kept together); enough for `mv a b`, never a full shell. */
export function shellWords(command: string): readonly string[] {
  const words: string[] = [];
  for (const match of command.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g))
    words.push(match[1] ?? match[2] ?? match[3] ?? '');
  return words;
}

interface ShellMove {
  readonly op: FileStateOp;
  readonly path: string;
}

/** The files a shell command moves, removes or copies (each `&&`, `;` or `|` part read on its own). */
export function shellMoves(command: string): readonly ShellMove[] {
  const out: ShellMove[] = [];
  for (const part of command.split(/&&|\|\||;|\|/)) {
    let words = shellWords(part.trim());
    if (words[0] === 'git' && (words[1] === 'mv' || words[1] === 'rm')) words = words.slice(1);
    const verb = words[0];
    const args = words.slice(1).filter((word) => !word.startsWith('-'));
    if (verb === 'rm') for (const path of args) out.push({ op: 'deleted', path });
    else if ((verb === 'mv' || verb === 'cp') && args.length >= 2) {
      const target = args.at(-1) ?? '';
      for (const source of args.slice(0, -1)) {
        // `mv a dir/`: the file keeps its name inside the folder.
        const name = source.split('/').at(-1) ?? source;
        const into = target.endsWith('/') ? `${target}${name}` : target;
        if (verb === 'mv') out.push({ op: 'deleted', path: source });
        out.push({ op: 'created', path: into });
      }
    }
  }
  return out.filter((move) => move.path !== '' && !move.path.includes('*'));
}

const normal = (path: string): string => path.replace(/^\.\//, '');

/** A tool's own name: a Claude Code run calls lent and MCP tools as `mcp__<server>__<name>`. */
export const bareToolName = (name: string): string => name.replace(/^mcp__.+?__/, '');

/**
 * One finished step's entries (before folding). `seen` answers whether the ledger already holds a path, which makes
 * a whole-file write `modified` instead of `created`.
 */
export function fileStateEntriesOf(
  event: Pick<FileStateEvent, 'tool' | 'input' | 'ok' | 'paths' | 'changed' | 'intent' | 'turnId'>,
  seen: (path: string) => boolean = () => false,
): readonly FileStateEntry[] {
  if (!event.ok) return [];
  const why = whyOf(event.intent);
  const entry = (path: string, op: FileStateOp): FileStateEntry => ({
    path: normal(path),
    op,
    why,
    turnId: event.turnId,
  });
  const named = [
    ...event.paths,
    ...[stringField(event.input, 'file_path', 'notebook_path', 'path')].filter((path): path is string => path !== null),
  ];
  const paths = [...new Set(named.map(normal))];
  const tool = bareToolName(event.tool);
  if (READ_TOOLS.test(tool)) return paths.map((path) => entry(path, 'examined'));
  if (WRITE_TOOLS.test(tool)) return paths.map((path) => entry(path, seen(path) ? 'modified' : 'created'));
  if (EDIT_TOOLS.test(tool)) return paths.map((path) => entry(path, 'modified'));
  if (DELETE_TOOLS.test(tool)) return paths.map((path) => entry(path, 'deleted'));
  if (MOVE_TOOLS.test(tool)) {
    const from = stringField(event.input, 'from', 'source', 'path');
    const to = stringField(event.input, 'to', 'destination', 'target');
    return [...(from === null ? [] : [entry(from, 'deleted')]), ...(to === null ? [] : [entry(to, 'created')])];
  }
  if (SHELL_TOOLS.test(tool)) {
    const command = stringField(event.input, 'command', 'cmd');
    const moves = command === null ? [] : shellMoves(command).map((move) => entry(move.path, move.op));
    // What a command changed under an approved plan (the step's `changed`), when its text did not say.
    const named = new Set(moves.map((move) => move.path));
    return [
      ...moves,
      ...event.changed
        .map(normal)
        .filter((path) => !named.has(path))
        .map((path) => entry(path, 'modified')),
    ];
  }
  // Any other edit-effect tool: what it changed.
  return event.changed.map((path) => entry(path, 'modified'));
}

/** How strong an op is when one path collects several (a file created then edited is still `created`). */
const STRENGTH: Readonly<Record<FileStateOp, number>> = { examined: 0, modified: 1, created: 2, deleted: 3 };

/**
 * The ledger: one row per path, oldest first by its first appearance. The op is the strongest seen, except that a
 * file deleted and then written again is `modified` (or `created`, if the session created it first); the why is the
 * newest non-empty one of the strongest op's entries.
 */
export function foldFileState(entries: readonly FileStateEntry[]): readonly FileStateEntry[] {
  const rows = new Map<string, FileStateEntry>();
  for (const next of entries) {
    const current = rows.get(next.path);
    if (current === undefined) {
      rows.set(next.path, next);
      continue;
    }
    let op: FileStateOp;
    if (current.op === 'deleted' && next.op !== 'examined') op = next.op === 'deleted' ? 'deleted' : 'modified';
    else op = STRENGTH[next.op] >= STRENGTH[current.op] ? next.op : current.op;
    // A created file that is deleted again leaves nothing behind: the row stays as `deleted`.
    const why = op === next.op && next.why !== '' ? next.why : current.why === '' ? next.why : current.why;
    const turnId = op === next.op ? next.turnId : current.turnId;
    rows.set(next.path, { path: next.path, op, why, turnId });
  }
  return [...rows.values()];
}

/** The ledger kept to `max` rows: examined rows go first, oldest first; changed files are never dropped first. */
export function boundLedger(rows: readonly FileStateEntry[], max: number = MAX_LEDGER_ROWS): readonly FileStateEntry[] {
  if (rows.length <= max) return rows;
  let over = rows.length - max;
  const kept = rows.filter((row) => {
    if (over > 0 && row.op === 'examined') {
      over -= 1;
      return false;
    }
    return true;
  });
  return kept.slice(kept.length - max);
}

const ORDER: readonly FileStateOp[] = ['created', 'modified', 'deleted', 'examined'];
const TITLES: Readonly<Record<FileStateOp, string>> = {
  created: 'Created',
  modified: 'Modified',
  deleted: 'Deleted',
  examined: 'Examined',
};

/**
 * The ledger as Markdown: one list per op, each line `path — why`; examined files are capped at `maxExamined`
 * (counted), changed ones at `maxChanged`. Null for an empty ledger.
 */
export function fileStateText(
  rows: readonly FileStateEntry[],
  options: { readonly maxChanged?: number; readonly maxExamined?: number; readonly heading?: string | null } = {},
): string | null {
  if (rows.length === 0) return null;
  const maxChanged = options.maxChanged ?? 60;
  const maxExamined = options.maxExamined ?? 20;
  const out: string[] = options.heading === null ? [] : [options.heading ?? '### Files (the file-state ledger)'];
  for (const op of ORDER) {
    const of = rows.filter((row) => row.op === op);
    if (of.length === 0) continue;
    const cap = op === 'examined' ? maxExamined : maxChanged;
    // The newest examined files are the ones worth re-reading.
    const shown = op === 'examined' ? of.slice(-cap) : of.slice(0, cap);
    out.push(`${TITLES[op]}:`);
    for (const row of shown) out.push(`- \`${row.path}\`${row.why === '' ? '' : ` — ${row.why}`}`);
    if (of.length > shown.length) out.push(`- and ${String(of.length - shown.length)} more`);
  }
  return out.join('\n');
}

/** A bounded in-memory ledger (the runtime's default `FileStatePort`); `sessions` caps how many it remembers. */
export function memoryFileState(sessions = 200): FileStatePort {
  const ledgers = new Map<string, FileStateEntry[]>();
  return {
    record(event) {
      let entries = ledgers.get(event.session.id);
      if (entries === undefined) {
        entries = [];
        ledgers.set(event.session.id, entries);
        if (ledgers.size > sessions) {
          const oldest = ledgers.keys().next().value;
          if (oldest !== undefined) ledgers.delete(oldest);
        }
      }
      const known = new Set(entries.map((entry) => entry.path));
      entries.push(...fileStateEntriesOf(event, (path) => known.has(path)));
      return Promise.resolve();
    },
    snapshot(sessionId) {
      return Promise.resolve(boundLedger(foldFileState(ledgers.get(sessionId) ?? [])));
    },
  };
}

const READ_ONLY_TOOL = /^(read_|list_|grep|glob|get_|search|find_|Read|Grep|Glob|LS|NotebookRead)/;

/**
 * The entries of a saved turn's steps (no live step data: a relayed Claude Code turn, a transcript read in): each
 * tool step's input and outcome, its intent the text of the model step that asked for it.
 */
export function fileStateOfSteps(
  steps: readonly Step[],
  turnId: string,
  seen: (path: string) => boolean = () => false,
): readonly FileStateEntry[] {
  const out: FileStateEntry[] = [];
  const known = new Set<string>();
  let intent = '';
  for (const step of steps) {
    if (step.kind === 'model') {
      intent = step.text;
      continue;
    }
    const name = bareToolName(step.call.name);
    const edits = !READ_ONLY_TOOL.test(name);
    const named = stringField(step.call.input, 'path', 'file_path', 'notebook_path', 'target');
    const entries = fileStateEntriesOf(
      {
        tool: step.call.name,
        input: step.call.input,
        ok: step.outcome.ok,
        paths: named === null ? [] : [named],
        changed: edits && named !== null && !SHELL_TOOLS.test(name) ? [named] : [],
        intent,
        turnId,
      },
      (path) => known.has(path) || seen(path),
    );
    for (const entry of entries) known.add(entry.path);
    out.push(...entries);
  }
  return out;
}
