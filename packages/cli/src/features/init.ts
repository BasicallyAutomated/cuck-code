/**
 * `/init` in the terminal (A2.26): the app's pipeline, on the folder the CLI's tools run in. agent-runtime's `planInit`
 * reads the project and PROPOSES its knowledge base; the person reviews it here (keep, drop or edit each item) and
 * `/init apply` writes what they kept through the knowledge store's `applyInit`, the same one the server uses. So
 * the terminal keeps the app's rules: an existing CLAUDE.md, AGENTS.md or rules file stays byte-identical, a file
 * `/init` did not write is never overwritten, `.env` files and keys are never read, and a refresh proposes only
 * what differs from what `/init` wrote last time.
 *
 * Commands are proven by running them, and they run as the agent's do: through the session's own tool host and its
 * permission mode, so each one asks first (plan mode runs none), the deny list holds, and a command nobody allowed
 * is reported as not proven. Writing the accepted items is the person's own `/init apply`, their consent for exactly
 * those writes (the deny list and the folder's confinement still apply).
 *
 * An edit is a draft file: `/init edit <n>` writes the item's text to a file in the state folder for the person's
 * own editor, and `/init apply` takes the draft as their version when it changed.
 */
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  INIT_COMMAND_TIMEOUT_MS,
  inProcessToolHost,
  knowledgeStore,
  moduleSnapshots,
  planInit,
  toolHostFiles,
  toolHostSource,
  type ApplyReport,
  type CommandRunner,
  type InitDecision,
  type InitDepth,
  type InitItem,
  type InitProposal,
} from '@cuckcode/agent-runtime';
import type { ToolHostPort } from '@cuckcode/agent-runtime/ports';
import type { ToolHost } from '../../../tool-host/src/host/types.ts';
import { say } from '../copy.ts';

const DEPTHS: readonly InitDepth[] = ['quick', 'standard', 'deep'];

export type InitCommand =
  | { readonly action: 'propose'; readonly depth: InitDepth; readonly refresh: boolean; readonly run: boolean }
  | { readonly action: 'show' | 'keep' | 'drop' | 'edit'; readonly items: readonly number[] }
  | { readonly action: 'apply' | 'cancel' | 'status' }
  | { readonly action: 'usage'; readonly problem: string };

/** `/init [quick|standard|deep] [--refresh] [--no-run]`, or a review step: `show|keep|drop|edit <n…>`, `apply`, `cancel`. */
export function parseInitCommand(args: readonly string[]): InitCommand {
  const [first, ...rest] = args;
  if (first === 'apply' || first === 'cancel' || first === 'status') {
    return rest.length === 0 ? { action: first } : { action: 'usage', problem: rest.join(' ') };
  }
  if (first === 'show' || first === 'keep' || first === 'drop' || first === 'edit') {
    const items = rest.flatMap((value) => value.split(',')).filter((value) => value !== '');
    const numbers = items.map((value) => (/^\d+$/.test(value) ? Number(value) : Number.NaN));
    if (numbers.length === 0 || numbers.some((value) => !Number.isInteger(value) || value < 1)) {
      return { action: 'usage', problem: rest.join(' ') || first };
    }
    if (first === 'edit' && numbers.length !== 1) return { action: 'usage', problem: rest.join(' ') };
    return { action: first, items: numbers };
  }
  let depth: InitDepth = 'standard';
  let refresh = false;
  let run = true;
  for (const value of args) {
    if (value === '--refresh') refresh = true;
    else if (value === '--no-run') run = false;
    else if ((DEPTHS as readonly string[]).includes(value)) depth = value as InitDepth;
    else return { action: 'usage', problem: value };
  }
  return { action: 'propose', depth, refresh, run };
}

/** What `/init` works on: the folder's files (reads, and the accepted writes) and the session's command runner. */
export interface InitPorts {
  /** The tool host on the folder, for reads and for the writes the person accepted (granted, deny list still on). */
  readonly files: ToolHostPort;
  /** Runs one command as the agent would (asks first), or null to prove none. */
  readonly runner: CommandRunner | null;
  readonly dataFolder: string;
  readonly projectId: string;
  readonly projectName: string;
  /** Where the drafts of `/init edit` go (the CLI's state folder). */
  readonly draftsDir: string;
  readonly now: () => number;
}

/** A proposal under review: each item kept or dropped, and any item's draft file. */
export class InitReview {
  readonly #keep = new Map<string, boolean>();
  readonly #drafts = new Map<string, string>();

  readonly proposal: InitProposal;
  readonly refresh: boolean;
  /** False for `--no-run`: the commands were found and not run. */
  readonly ran: boolean;

  constructor(proposal: InitProposal, refresh: boolean, ran = true) {
    this.proposal = proposal;
    this.refresh = refresh;
    this.ran = ran;
    // A conflict (the person edited the file since `/init` wrote it) is never applied by itself: it starts dropped.
    for (const item of proposal.items) this.#keep.set(item.id, item.action !== 'conflict');
  }

  item(number: number): InitItem | null {
    return this.proposal.items[number - 1] ?? null;
  }
  kept(item: InitItem): boolean {
    return this.#keep.get(item.id) === true;
  }
  draftOf(item: InitItem): string | null {
    return this.#drafts.get(item.id) ?? null;
  }
  set(item: InitItem, keep: boolean): void {
    this.#keep.set(item.id, keep);
  }
  setDraft(item: InitItem, file: string): void {
    this.#drafts.set(item.id, file);
    this.#keep.set(item.id, true);
  }

  /** The decisions to apply: a dropped item is dropped; a kept item with a changed draft is the person's edit. */
  async decisions(): Promise<readonly InitDecision[]> {
    const out: InitDecision[] = [];
    for (const item of this.proposal.items) {
      if (!this.kept(item)) {
        out.push({ itemId: item.id, decision: 'drop' });
        continue;
      }
      const draft = this.draftOf(item);
      const original = editableText(item);
      const edited = draft === null ? null : await readFile(draft, 'utf8').catch(() => null);
      if (edited !== null && edited !== original) out.push({ itemId: item.id, decision: 'edit', content: edited });
      else out.push({ itemId: item.id, decision: 'accept' });
    }
    return out;
  }
}

/** The text a person edits: a document's content, a tripwire's memory (an invariant has none). */
function editableText(item: InitItem): string | null {
  if (item.kind === 'tripwire') return item.tripwire?.memoryText ?? null;
  if (item.kind === 'invariant') return null;
  return item.content;
}

function itemLine(review: InitReview, item: InitItem, number: number): string {
  const state = !review.kept(item) ? 'drop' : review.draftOf(item) === null ? 'keep' : 'edit';
  const target = item.path ?? (item.kind === 'invariant' ? say('init.invariantTarget') : say('init.tripwireTarget'));
  return `  ${String(number).padStart(2)}. [${state}] ${item.action} ${item.title} → ${target}`;
}

/** The proposal as the person reviews it: the items numbered, what was kept, the commands, how to go on. */
export function describeReview(review: InitReview, options: { readonly headless?: boolean } = {}): string {
  const { proposal } = review;
  const headless = options.headless === true;
  const lines: string[] = [];
  if (proposal.items.length === 0) {
    lines.push(say(review.refresh ? 'init.nothingChanged' : 'init.nothingToPropose'));
  } else {
    const params = { count: proposal.items.length, depth: proposal.depth };
    lines.push(headless ? say('init.headless.proposed', params) : say('init.proposed', params));
    proposal.items.forEach((item, index) => lines.push(itemLine(review, item, index + 1)));
  }
  if (proposal.keptFiles.length > 0) lines.push(say('init.keptFiles', { list: proposal.keptFiles.join(', ') }));
  if (proposal.keptTargets.length > 0) lines.push(say('init.keptTargets', { list: proposal.keptTargets.join(', ') }));
  if (proposal.commands.length > 0) {
    const list = proposal.commands
      .map((command) => {
        const state = command.proven
          ? say('init.proven')
          : !review.ran && command.durationMs === null && command.purpose !== 'dev'
            ? say('init.notRun')
            : (command.note ?? say('init.notProven'));
        return `${command.command} (${state})`;
      })
      .join(', ');
    lines.push(say('init.commands', { list }));
  }
  if (proposal.explorers.length > 0) {
    lines.push(say('init.explorers', { list: proposal.explorers.map((explorer) => explorer.module).join(', ') }));
  }
  // `cuck init` has no dialog: its /init show|keep|apply hints would point at commands it does not take.
  if (proposal.items.length > 0 && !headless) lines.push(say('init.next'));
  return lines.join('\n');
}

/** A tool host port that carries the person's grant (their own `/init apply`) on every call. */
export function grantedPort(host: ToolHost): ToolHostPort {
  const base = inProcessToolHost(host);
  let calls = 0;
  return {
    ...base,
    async call(call, options) {
      calls += 1;
      const result = await host.call(
        { id: `init-${String(calls)}`, tool: call.tool, input: call.input },
        { signal: options.signal, grant: true },
      );
      return result;
    },
  };
}

/** Each detected command once, through `call` (the session's tool host: it asks, plan mode refuses), with a timeout. */
export function sessionRunner(
  call: (
    input: { readonly command: string; readonly cwd?: string; readonly timeoutMs: number },
    signal: AbortSignal,
  ) => Promise<{ readonly ok: boolean; readonly output?: unknown }>,
  timeoutMs = INIT_COMMAND_TIMEOUT_MS,
): CommandRunner {
  return {
    async run(candidate, signal) {
      const result = await call(
        { command: candidate.command, ...(candidate.cwd === '.' ? {} : { cwd: candidate.cwd }), timeoutMs },
        signal,
      );
      if (!result.ok) return { exitCode: null, timedOut: false, durationMs: 0 };
      const output = result.output as { exitCode: number | null; termination?: string; durationMs: number };
      return { exitCode: output.exitCode, timedOut: output.termination === 'timeout', durationMs: output.durationMs };
    },
  };
}

/** Proposes: reads the folder (and, for a refresh, what `/init` wrote last time) and writes nothing. */
export async function proposeInit(
  ports: InitPorts,
  request: { readonly depth: InitDepth; readonly refresh: boolean; readonly run: boolean },
  signal: AbortSignal,
): Promise<InitReview> {
  const store = knowledgeStore(toolHostFiles(ports.files), ports.dataFolder);
  const manifest = await store.manifest(signal);
  const proposal = await planInit(
    {
      source: toolHostSource(ports.files),
      runner: request.run ? ports.runner : null,
      depth: request.depth,
      projectName: ports.projectName,
      dataFolder: ports.dataFolder,
      now: ports.now(),
      previousManifest: request.refresh && manifest.appliedAt !== null ? manifest.files : null,
    },
    signal,
  );
  return new InitReview(proposal, request.refresh, request.run);
}

/** Writes what the person kept (their edits included) and nothing they dropped. */
export async function applyReview(ports: InitPorts, review: InitReview, signal: AbortSignal): Promise<ApplyReport> {
  const store = knowledgeStore(toolHostFiles(ports.files), ports.dataFolder);
  return store.applyInit(
    {
      projectId: ports.projectId,
      items: review.proposal.items,
      decisions: await review.decisions(),
      modules: moduleSnapshots(review.proposal.index),
      newId: randomUUID,
      now: ports.now(),
    },
    signal,
  );
}

export function describeApply(report: ApplyReport): string {
  const lines = [
    say('init.applied', {
      files: report.written.length,
      invariants: report.invariants.length,
      tripwires: report.tripwires.length,
    }),
  ];
  if (report.written.length > 0) lines.push(say('init.written', { list: report.written.join(', ') }));
  for (const skipped of report.skipped)
    lines.push(say('init.skipped', { item: skipped.itemId, reason: skipped.reason }));
  return lines.join('\n');
}

/** The review in progress, per session runtime (one at a time; a new `/init` replaces it). */
const reviews = new WeakMap<object, InitReview>();

/** Runs one `/init` line against `ports`; the text to print. `owner` keys the review in progress. */
export async function runInitCommand(
  owner: object,
  ports: InitPorts,
  args: readonly string[],
  signal: AbortSignal,
): Promise<string> {
  const command = parseInitCommand(args);
  if (command.action === 'usage') return say('init.usage', { value: command.problem });
  if (command.action === 'propose') {
    const review = await proposeInit(ports, command, signal);
    if (review.proposal.items.length > 0) reviews.set(owner, review);
    else reviews.delete(owner);
    return describeReview(review);
  }
  const review = reviews.get(owner);
  if (review === undefined) return say('init.noReview');
  switch (command.action) {
    case 'status':
      return describeReview(review);
    case 'cancel':
      reviews.delete(owner);
      return say('init.cancelled');
    case 'apply': {
      const report = await applyReview(ports, review, signal);
      reviews.delete(owner);
      return describeApply(report);
    }
    default: {
      const items = command.items.map((number) => ({ number, item: review.item(number) }));
      const missing = items.find((entry) => entry.item === null);
      if (missing !== undefined) {
        return say('init.noItem', { number: missing.number, count: review.proposal.items.length });
      }
      const found = items.map((entry) => ({ number: entry.number, item: entry.item as InitItem }));
      if (command.action === 'show') {
        return found
          .map(({ number, item }) => `${itemLine(review, item, number)}\n${editableText(item) ?? describeRule(item)}`)
          .join('\n\n');
      }
      if (command.action === 'edit') {
        const { number, item } = found[0] as { number: number; item: InitItem };
        const text = editableText(item);
        if (text === null) return say('init.notEditable', { number });
        const file = review.draftOf(item) ?? path.join(ports.draftsDir, `${String(ports.now())}-${String(number)}.md`);
        if (review.draftOf(item) === null) {
          await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
          await writeFile(file, text, { mode: 0o600 });
        }
        review.setDraft(item, file);
        return say('init.editDraft', { number, path: file });
      }
      for (const { item } of found) review.set(item, command.action === 'keep');
      return describeReview(review);
    }
  }
}

/** An invariant's rule, for `/init show` (it has no text of its own). */
function describeRule(item: InitItem): string {
  return item.invariant === null ? '' : JSON.stringify(item.invariant.rule);
}
