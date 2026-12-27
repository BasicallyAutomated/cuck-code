/**
 * stripAnsi — a program's output as plain text: terminal control sequences removed (colours and styles, cursor
 * movement and erasing, OSC titles and hyperlinks — whose visible text stays), carriage-return overwrites resolved
 * per line (a progress bar's last state), and the other C0 control characters dropped (tab and newline kept).
 */

/* eslint-disable no-control-regex -- reason: these patterns exist to match terminal control characters */
/** OSC (`ESC ]` … BEL or ST): titles, hyperlinks (OSC 8 keeps the link's visible text, which follows it). */
const OSC = /\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)/g;
/** CSI (`ESC [` or the 8-bit `\u009b`): parameters, intermediates, one final byte. */
const CSI = /(?:\u001b\[|\u009b)[0-?]*[ -/]*[@-~]/g;
/** Other escapes: `ESC` + one character (charset selection takes one more). */
const ESCAPE = /\u001b(?:[()*+][\x20-\x7e]|[\x20-\x2f]*[\x30-\x7e])?/g;
/** C0 controls except tab (\t), newline (\n) and carriage return (\r, resolved below), plus DEL. */
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;
/* eslint-enable no-control-regex */

/** Within one line, `\r` returns to the start: later text overwrites earlier text, character by character. */
function resolveCarriageReturns(line: string): string {
  if (!line.includes('\r')) return line;
  let out = '';
  for (const segment of line.split('\r')) {
    out = segment.length >= out.length ? segment : segment + out.slice(segment.length);
  }
  return out;
}

export function stripAnsi(text: string): string {
  const plain = text.replace(OSC, '').replace(CSI, '').replace(ESCAPE, '').replace(CONTROL, '');
  return plain.replace(/\r\n/g, '\n').split('\n').map(resolveCarriageReturns).join('\n');
}
