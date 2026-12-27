/**
 * Copy in the terminal UI (A2.42; 2026-11-15): the
 * terminal's own clipboard escape, OSC 52 (`ESC ] 52 ; c ; <base64> BEL`). It travels inside the session's output,
 * so it works wherever the terminal is: over SSH, and through tmux and screen.
 *
 *  - tmux: the plain sequence first (tmux with `set-clipboard on` takes it into its paste buffer and forwards it to
 *    the outer terminal), then the same sequence wrapped in tmux's passthrough (`ESC P tmux; … ESC \`, every ESC
 *    inside doubled) for a tmux that passes sequences through (`allow-passthrough on`) instead.
 *  - GNU screen: wrapped in a DCS (`ESC P … ESC \`), screen's own passthrough.
 *  - anything else: the plain sequence.
 *
 * Nothing is drawn: the escape moves no cursor and prints nothing, so it can be written beside Ink's output.
 */

/** The environment it reads (`TMUX`, `STY`, `TERM`): which multiplexer the program runs inside. */
export type ClipboardEnv = Readonly<Record<string, string | undefined>>;

/** Terminals cap OSC 52 (xterm's default is about 100 KB of base64); past this the copy is refused, not cut. */
export const MAX_COPY_BYTES = 74_000;

const ESC = '\u001b';
const BEL = '\u0007';
const ST = `${ESC}\\`;

/** The bytes that put `text` on the clipboard, for the multiplexer `env` names; null when the text is too long. */
export function osc52(text: string, env: ClipboardEnv): string | null {
  const bytes = Buffer.from(text, 'utf8');
  if (bytes.length > MAX_COPY_BYTES) return null;
  const plain = `${ESC}]52;c;${bytes.toString('base64')}${BEL}`;
  if ((env['TMUX'] ?? '') !== '') {
    return `${plain}${ESC}Ptmux;${plain.replaceAll(ESC, `${ESC}${ESC}`)}${ST}`;
  }
  if ((env['STY'] ?? '') !== '' || (env['TERM'] ?? '').startsWith('screen')) {
    return `${ESC}P${plain}${ST}`;
  }
  return plain;
}

/** Copies `text` by writing the escape; answers whether it was written (false: too long to copy this way). */
export function copyToClipboard(
  text: string,
  write: (bytes: string) => void,
  env: ClipboardEnv = process.env,
): boolean {
  const bytes = osc52(text, env);
  if (bytes === null) return false;
  write(bytes);
  return true;
}

/**
 * What Ctrl+Y copies (A2.42): the newest handed-back command (a `hand_back` part, in the turn running now or the
 * newest finished one that has one), else the newest reply's text; null when there is nothing yet.
 */
/** What copyTarget reads of a turn (a TurnSnapshot is one): its parts and its text. */
export interface CopySource {
  readonly parts: readonly ({ readonly type: string; readonly command?: unknown } | undefined)[];
  readonly text: string;
}

export function copyTarget(
  snapshots: readonly CopySource[],
): { readonly kind: 'command' | 'reply'; readonly text: string } | null {
  for (let at = snapshots.length - 1; at >= 0; at -= 1) {
    const parts = snapshots[at]?.parts ?? [];
    for (let index = parts.length - 1; index >= 0; index -= 1) {
      const part = parts[index];
      if (part?.type === 'hand_back' && typeof part.command === 'string')
        return { kind: 'command', text: part.command };
    }
  }
  for (let at = snapshots.length - 1; at >= 0; at -= 1) {
    const text = snapshots[at]?.text ?? '';
    if (text.trim() !== '') return { kind: 'reply', text };
  }
  return null;
}
