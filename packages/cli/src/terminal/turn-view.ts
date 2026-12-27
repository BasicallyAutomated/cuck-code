/**
 * A turn as terminal blocks, in the order things happened: the reply's text (markdown) between its parts (one row
 * per step, an edit as a panel), the notes the CLI added (a session-wide allowance), and how it ended when it did not
 * complete. Pure: the live view and the scrollback render the same blocks.
 *
 * Each timeline item renders to at most one block, and `itemDone` says when an item can no longer change, so the
 * interactive session prints a turn's finished items to the scrollback as they finish and redraws only the rest
 * (a turn taller than the screen, redrawn whole, leaves a stale copy in the scrollback at every frame).
 */
import type { MessagePart, TestRunPart } from '../../../sdk/src/index.ts';
import { say } from '../copy.ts';
import type { TurnSnapshot } from '../turn.ts';
import type { Painter } from './colors.ts';
import { renderMarkdown } from './markdown.ts';
import { DEFAULT_WIDTH, renderPart, renderPlanProgress } from './parts.ts';

/** What a block is, which decides the space around it: steps and prose sit together, a panel stands apart. */
export type BlockKind = 'step' | 'prose' | 'panel' | 'end';

export interface TurnBlock {
  readonly kind: BlockKind;
  readonly text: string;
}

export interface TurnViewOptions {
  /** Columns a panel spans (the terminal's width). */
  readonly width?: number;
  /** The checkpoint command as the person's naming style says it (`/aftercare`); default `/checkpoint`. */
  readonly checkpointCommand?: string;
}

type ToolResultPart = Extract<MessagePart, { type: 'tool_result' }>;

/** The test run a command produced (the same stream), drawn in the command's row. */
function testOf(snapshot: TurnSnapshot, streamId: string): TestRunPart | null {
  for (const part of snapshot.parts) if (part?.type === 'test_run' && part.runId === streamId) return part;
  return null;
}

function resultOf(snapshot: TurnSnapshot, callId: string): ToolResultPart | null {
  for (const part of snapshot.parts) if (part?.type === 'tool_result' && part.toolCallId === callId) return part;
  return null;
}

/** Whether another part's row already shows this one (a test run under its command, a result under its call). */
function merged(snapshot: TurnSnapshot, part: MessagePart): boolean {
  if (part.type === 'test_run')
    return snapshot.parts.some((other) => other?.type === 'command' && other.streamId === part.runId);
  if (part.type === 'tool_result')
    return snapshot.parts.some((other) => other?.type === 'tool_call' && other.id === part.toolCallId);
  return false;
}

/** Whether the item at `index` is final (true) or can still change (false). Everything is final once a turn ends. */
export function itemDone(snapshot: TurnSnapshot, index: number): boolean {
  if (snapshot.status !== 'running') return true;
  const item = snapshot.items[index];
  if (item === undefined) return false;
  const last = index === snapshot.items.length - 1;
  if (item.kind === 'note') return true;
  if (item.kind === 'text') return !last;
  const part = snapshot.parts[item.index];
  if (part === undefined) return false;
  if (snapshot.askingIndex === item.index) return false;
  switch (part.type) {
    case 'file_edit':
      return part.status !== 'pending';
    case 'command': {
      if (part.status === 'running' || part.status === 'pending') return false;
      return testOf(snapshot, part.streamId)?.status !== 'running';
    }
    case 'test_run':
      return part.status !== 'running';
    case 'tool_call':
      return resultOf(snapshot, part.id) !== null;
    case 'thinking':
      return part.durationMs !== undefined || !last;
    case 'permission_request':
      return part.decision !== null;
    case 'hand_back':
      return part.status !== 'offered' && part.status !== 'running';
    default:
      return true;
  }
}

/** The block for the item at `index` (null: it shows nothing of its own). */
export function renderItem(
  snapshot: TurnSnapshot,
  index: number,
  painter: Painter,
  options: TurnViewOptions = {},
): TurnBlock | null {
  const item = snapshot.items[index];
  if (item === undefined) return null;
  if (item.kind === 'text') {
    const text = renderMarkdown(item.text, painter);
    return text === '' ? null : { kind: 'prose', text };
  }
  if (item.kind === 'note') return { kind: 'step', text: painter.muted(`${painter.glyphs.step} ${item.text}`) };
  const part = snapshot.parts[item.index];
  if (part === undefined) return null;
  // A command waiting for permission shows in the question itself, not as a row as well.
  if (part.type === 'command' && snapshot.askingIndex === item.index) return null;
  const line = snapshot.commandLines[item.index];
  const text = renderPart(part, painter, {
    width: options.width ?? DEFAULT_WIDTH,
    merged: merged(snapshot, part),
    ...(part.type === 'command'
      ? {
          liveOutput: snapshot.liveOutput,
          test: testOf(snapshot, part.streamId),
          ...(line === undefined ? {} : { line }),
        }
      : {}),
    ...(part.type === 'tool_call' ? { result: resultOf(snapshot, part.id) } : {}),
    ...(options.checkpointCommand === undefined ? {} : { checkpointCommand: options.checkpointCommand }),
  });
  if (text === '') return null;
  const kind: BlockKind = part.type === 'file_edit' ? 'panel' : part.type === 'text' ? 'prose' : 'step';
  return { kind, text };
}

/** How the turn ended, when it did not complete (null: it completed, or it still runs). */
export function renderEnd(snapshot: TurnSnapshot, painter: Painter): TurnBlock | null {
  switch (snapshot.status) {
    case 'stopped':
      return { kind: 'end', text: painter.paint('warning', say('tui.cancelled')) };
    case 'error':
      return {
        kind: 'end',
        text: painter.paint('danger', say('tui.error', { message: snapshot.error?.message ?? '' })),
      };
    case 'max-turns':
      return { kind: 'end', text: painter.paint('warning', say('errors.maxTurns', { turns: snapshot.steps - 1 })) };
    case 'permission':
    case 'completed':
    case 'running':
      return null;
  }
}

/** The live line for a running turn's plan (`▪ Plan 2/3 · Run the tests`), or null. */
export function renderLivePlan(snapshot: TurnSnapshot, painter: Painter): string | null {
  if (snapshot.status !== 'running') return null;
  for (let index = snapshot.parts.length - 1; index >= 0; index -= 1) {
    const part = snapshot.parts[index];
    if (part?.type === 'plan') return renderPlanProgress(part, painter);
  }
  return null;
}

/**
 * Whether a blank row goes between two blocks: around a panel when the terminal cannot fill one (with tints, its
 * half-block edges are the space), and before how a turn ended.
 */
export function gapBetween(before: BlockKind | null, after: BlockKind, painter: Painter): boolean {
  if (before === null) return false;
  if (after === 'end') return true;
  return !painter.tinted && (before === 'panel' || after === 'panel');
}

/** The blocks from item `from` on (and how the turn ended), in order. */
export function renderTurn(
  snapshot: TurnSnapshot,
  painter: Painter,
  options: TurnViewOptions = {},
  from = 0,
): TurnBlock[] {
  const blocks: TurnBlock[] = [];
  for (let index = from; index < snapshot.items.length; index += 1) {
    const block = renderItem(snapshot, index, painter, options);
    if (block !== null) blocks.push(block);
  }
  const end = renderEnd(snapshot, painter);
  if (end !== null) blocks.push(end);
  return blocks;
}

/** A turn's blocks as one text, spaced as the session shows them (tests). */
export function turnText(snapshot: TurnSnapshot, painter: Painter, options: TurnViewOptions = {}): string {
  let before: BlockKind | null = null;
  let out = '';
  for (const block of renderTurn(snapshot, painter, options)) {
    out += (before === null ? '' : '\n') + (gapBetween(before, block.kind, painter) ? '\n' : '') + block.text;
    before = block.kind;
  }
  return out;
}
