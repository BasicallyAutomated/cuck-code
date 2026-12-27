/**
 * The interactive session's fixed lines, as the design draws them (pure: styled text from facts, so tests read them):
 *
 *   <●> CUCK CODE   0.1 · project acme/api · server sandbox · Sonnet 5.5   the header (the iris in the accent)
 *   Type a task, or /help. Enter sends, Shift+Enter adds a line.         the hint
 *   ▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄
 *    ›  Ask, or /help                                                    the prompt, a filled bar
 *   ▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀
 *    MODEL Sonnet 5.5   MODE Ask first   PROJECT acme/api   TOKENS 18.2k   Ctrl+Y copy · Ctrl+C stop · ↑ history
 */
import type { ListModelsResult, MessageUsage } from '../../../sdk/src/index.ts';
import type { PermissionMode } from '../../../tool-host/src/protocol/permissions.ts';
import type { cli } from '../../../../src/copy/en/cli.ts';
import { say } from '../copy.ts';
import type { Painter } from '../terminal/colors.ts';
import { drawMark } from '../terminal/glyphs.ts';
import { fit, hardWrap, panel, truncate, visibleWidth } from '../terminal/layout.ts';
import type { EditorState } from './editor.ts';

const CURSOR = ' ';

/** The model's display name: the one asked for, else the server's default; its id when the list has no name. */
export function modelName(
  models: ListModelsResult | null,
  model: string | null,
  /**
   * A real engine: its chat picker's default (`fake/echo` locally) is not what answers a code session, so the
   * header says the picked model, else the one that last answered, else "auto" (../models.ts).
   */
  engine?: { readonly answered: string | null },
): string {
  if (engine !== undefined) return model ?? engine.answered ?? say('tui.defaultModel');
  const id = model ?? models?.defaultModelId ?? null;
  if (id === null) return say('tui.defaultModel');
  return models?.models.find((entry) => entry.id === id)?.name ?? id;
}

export interface HeaderFacts {
  readonly version: string;
  readonly project: string;
  readonly server: string;
  readonly model: string;
}

/** The mark, the brand's name in bold capitals (the default ink), then `0.1 · project … · server … · model` muted. */
export function headerLine(facts: HeaderFacts, painter: Painter): string {
  const name = painter.bold(say('tui.brand').toUpperCase());
  return `${drawMark(painter)} ${name}   ${painter.muted(say('tui.header', facts))}`;
}

/** Tokens as the status bar counts them: `950`, `18.2k`, `412k`, `1.3M`. */
export function compactCount(count: number): string {
  if (count < 1_000) return String(count);
  if (count < 1_000_000) return `${(count / 1_000).toFixed(count < 100_000 ? 1 : 0).replace(/\.0$/, '')}k`;
  return `${(count / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
}

const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2 });

export interface StatusFacts {
  readonly model: string;
  readonly mode: PermissionMode;
  readonly project: string;
  readonly usage: MessageUsage | null;
}

/**
 * The status bar's left side, as labelled facts — `MODEL Sonnet 5.5   MODE Ask first   PROJECT acme/api   TOKENS
 * 18.2k   COST $0.04` — each label muted in capitals (the terminal's version of the app's tracked table header), each
 * value in the default ink; a mode other than Ask first in the warning colour, bypass in the danger colour.
 */
export function statusFacts(facts: StatusFacts, painter: Painter): string {
  const fact = (label: keyof typeof cli.status.labels, value: string): string =>
    `${painter.muted(say(`status.labels.${label}`).toUpperCase())} ${value}`;
  const mode = say(`modes.${facts.mode}`);
  const parts = [
    fact('model', facts.model),
    fact('mode', facts.mode === 'ask' ? mode : painter.paint(facts.mode === 'bypass' ? 'danger' : 'warning', mode)),
    fact('project', facts.project),
  ];
  const { usage } = facts;
  if (usage !== null) {
    parts.push(fact('tokens', compactCount(usage.inputTokens + usage.outputTokens)));
    if (usage.costMicros !== null) parts.push(fact('cost', money.format(usage.costMicros / 1_000_000)));
  }
  return parts.join('   ');
}

/** One full-width filled row: `left` on the left, `right` on the right (dropped when they do not both fit). */
export function statusBar(left: string, right: string, painter: Painter, width: number): string {
  const inner = Math.max(1, width - 2);
  const room = inner - visibleWidth(left) - visibleWidth(right);
  const row = room >= 2 ? `${left}${' '.repeat(room)}${right}` : truncate(left, inner);
  return painter.tint('status', ` ${fit(row, inner)} `);
}

/** The prompt's text with its cursor: `› ` (bold, the default ink) then the text, or the short placeholder. */
export function editorLines(state: EditorState | null, painter: Painter): string[] {
  const prompt = `${painter.bold(painter.glyphs.prompt)} `;
  const placeholder = (text: string) =>
    painter.level === 0 ? painter.muted(text) : painter.paint('placeholder', text);
  // Inactive (a question waits above): the hint where the cursor would be.
  if (state === null) return [`${prompt}${placeholder(say('tui.answerAbove'))}`];
  if (state.value === '') return [`${prompt}${painter.inverse(CURSOR)}${placeholder(say('tui.placeholder'))}`];
  const { value, cursor } = state;
  const at = value[cursor];
  const shown =
    at === undefined
      ? `${value}${painter.inverse(CURSOR)}`
      : at === '\n'
        ? `${value.slice(0, cursor)}${painter.inverse(CURSOR)}\n${value.slice(cursor + 1)}`
        : `${value.slice(0, cursor)}${painter.inverse(at)}${value.slice(cursor + 1)}`;
  return shown.split('\n').map((line, index) => (index === 0 ? prompt : '  ') + line);
}

/** The prompt as a filled bar (the lines as they are where the terminal has no tints). */
export function inputBar(state: EditorState | null, painter: Painter, width: number): string {
  const lines = editorLines(state, painter);
  if (!painter.tinted) return lines.join('\n');
  const rows = lines.flatMap((line) => hardWrap(line, Math.max(1, width - 2)));
  return panel(rows, painter, { width, tint: 'input', indent: 0, padding: 1 });
}
