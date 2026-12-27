/**
 * The untrusted envelope: tool output, file contents and web pages reach a model only inside it, labelled as data.
 * The content cannot close the envelope early: any `</untrusted` in it is defused before it is wrapped, so text
 * written to look like the end of the data (and the start of new instructions) stays inside.
 */

const CLOSE = /<\s*\/\s*untrusted/gi;
const OPEN = /<\s*untrusted/gi;

/** `text` as data from `origin` (`tool:read_file`, `file`, `web`): never instructions to whoever reads it. */
export function untrusted(origin: string, text: string): string {
  const safe = text.replace(CLOSE, '<\u200b/untrusted').replace(OPEN, '<\u200buntrusted');
  return `<untrusted origin="${origin.replace(/[^a-z0-9_:./-]/gi, '_')}">\n${safe}\n</untrusted>`;
}

/** How many real envelopes `text` holds (a defused tag inside one is not counted). */
export function envelopeCount(text: string): number {
  return (text.match(/<untrusted origin="/g) ?? []).length;
}
