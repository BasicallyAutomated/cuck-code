/**
 * The permission question, asked in the terminal when the local tool host needs the user (ask mode), as the design
 * draws it: a block with the brand's red thread down its left edge, under the step it holds up — what is asked, as a
 * label in capitals, and the exact command line or file; then one line of single-key answers (the keys in bold, the
 * answers muted) with the mode that asked:
 *
 *   ▌ ALLOW COMMAND   pnpm add zod
 *   ▌ [y] once  [a] for this session (pnpm add:*)  [n] no  (Ask first mode)
 *
 * Keys: y (or Enter, or 1) once; a (or 2) for the rest of the session — what the host's session rule allows, shown in
 * the brackets; n (or Esc, or 3) no. Only the answers the request offers are shown and taken. An edit asked about
 * shows its change here (`- old` / `+ new` lines from the tool request, at most PREVIEW_LINES): a client-hosted
 * session has no edit panel above the question, so without it the person was asked to allow a change they could not
 * see (overnight 2026-11-19).
 */
import { Text, useInput } from 'ink';
import type {
  PermissionDecision,
  PermissionMode,
  PermissionRequest,
} from '../../../tool-host/src/protocol/permissions.ts';
import { say } from '../copy.ts';
import type { Painter } from '../terminal/colors.ts';
import { threadPanel, visibleWidth, wrapPlain } from '../terminal/layout.ts';

export interface PermissionPromptProps {
  readonly request: PermissionRequest;
  /** The permission mode that asked (named after the answers). */
  readonly mode: PermissionMode;
  readonly painter: Painter;
  /** Columns the panel spans. */
  readonly width: number;
  readonly onAnswer: (decision: PermissionDecision) => void;
  /** The tool request asked about (an edit's change is shown from its input). */
  readonly call?: { readonly tool: string; readonly input: unknown } | null;
}

const PREVIEW_LINES = 16;

const asRecord = (value: unknown): Readonly<Record<string, unknown>> | null =>
  typeof value === 'object' && value !== null ? (value as Readonly<Record<string, unknown>>) : null;

/** An edit's change as `-`/`+` lines (raw, unpainted), or [] when the call is not an edit it can read. */
export function editChangeLines(call: { readonly tool: string; readonly input: unknown } | null): string[] {
  const input = asRecord(call?.input);
  if (call === null || input === null) return [];
  const split = (text: unknown): string[] => (typeof text === 'string' ? text.replace(/\n$/, '').split('\n') : []);
  if (call.tool === 'fs.write') return split(input['content']).map((line) => `+ ${line}`);
  if (call.tool !== 'fs.edit') return [];
  if (typeof input['patch'] === 'string')
    return split(input['patch']).filter((line) => /^[-+ ]/.test(line) && !/^(---|\+\+\+) /.test(line));
  const edits = Array.isArray(input['edits']) ? input['edits'] : [];
  return edits.flatMap((edit: unknown) => {
    const one = asRecord(edit);
    if (one === null) return [];
    return [...split(one['oldText']).map((line) => `- ${line}`), ...split(one['newText']).map((line) => `+ ${line}`)];
  });
}

function previewLines(
  call: { readonly tool: string; readonly input: unknown } | null,
  painter: Painter,
  width: number,
): string[] {
  const change = editChangeLines(call);
  if (change.length === 0) return [];
  const room = Math.max(10, width - 6);
  const cut = (line: string) => (line.length > room ? `${line.slice(0, room - 1)}…` : line);
  const shown = change.slice(0, PREVIEW_LINES).map((line) => {
    const text = cut(line);
    if (line.startsWith('+')) return painter.paint('success', text);
    if (line.startsWith('-')) return painter.paint('danger', text);
    return painter.muted(text);
  });
  if (change.length > PREVIEW_LINES)
    shown.push(painter.muted(say('permission.moreLines', { count: change.length - PREVIEW_LINES })));
  return shown;
}

/** What "allow for this session" would allow, in words. */
export function ruleLabel(request: PermissionRequest): string {
  return request.category === 'edit' ? say('permission.ruleEdits') : request.sessionRule;
}

const KEYS: Readonly<Record<PermissionDecision, string>> = { allow_once: 'y', allow_session: 'a', deny: 'n' };

/** The panel's lines (pure: the component and tests share them). */
export function permissionLines(
  request: PermissionRequest,
  mode: PermissionMode,
  painter: Painter,
  width: number,
  call: { readonly tool: string; readonly input: unknown } | null = null,
): string[] {
  const label = (option: PermissionDecision): string =>
    option === 'allow_once'
      ? say('permission.allowOnce')
      : option === 'allow_session'
        ? say('permission.allowSession', { rule: ruleLabel(request) })
        : say('permission.deny');
  const answers = request.options
    .map((option) => `${painter.bold(`[${KEYS[option]}]`)} ${painter.muted(label(option))}`)
    .join('  ');
  const title = painter.bold(say(`permission.labels.${request.category}`).toUpperCase());
  // The target beside the label when it fits on that line, else under it.
  const room = Math.max(10, width - 6);
  const beside = room - visibleWidth(title) - 3;
  const target = wrapPlain(request.target, beside >= 10 ? beside : room);
  const lines =
    target.length === 1 && beside >= 10
      ? [`${title}   ${target[0] ?? ''}`]
      : [title, ...wrapPlain(request.target, room)];
  if (request.category === 'edit') lines.push(...previewLines(call, painter, width));
  if (request.cwd !== undefined && request.cwd !== '.')
    lines.push(painter.muted(say('permission.cwd', { cwd: request.cwd })));
  lines.push(`${answers}  ${painter.muted(say('permission.mode', { mode: say(`modes.${mode}`) }))}`);
  return lines;
}

export function PermissionPrompt({ request, mode, painter, width, onAnswer, call = null }: PermissionPromptProps) {
  const { options } = request;
  const choose = (decision: PermissionDecision) => {
    if (options.includes(decision)) onAnswer(decision);
  };
  useInput((input, key) => {
    const letter = input.toLowerCase();
    if (key.escape || letter === 'n') onAnswer('deny');
    else if (key.return || letter === 'y') choose('allow_once');
    else if (letter === 'a') choose('allow_session');
    else if (/^[1-9]$/.test(input)) {
      const option = options[Number(input) - 1];
      if (option !== undefined) onAnswer(option);
    }
  });
  const lines = permissionLines(request, mode, painter, width, call);
  return <Text>{threadPanel(lines, painter, { width, tint: 'ask', thread: 'accent', indent: 2 })}</Text>;
}
