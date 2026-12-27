/**
 * What of a reply is read aloud (a chat's voice turn, ./voice-turn.ts): its words, never its tools. A coding reply's
 * text parts are the stretches of words between its tool calls ("Let me look at the tests…", then the answer), so
 * only the stretch after its last other part is read: the answer, not the narration. Code blocks are left out (a
 * listing read aloud helps no one), and the Markdown marks go: a link reads as its words, `code` as its text, a
 * heading or a bullet as its line.
 */
import type { Message } from '../../../api/contract/index.ts';

/** The reply's last stretch of words (its whole content when it has no parts). */
function lastWords(message: Message): string {
  const parts = message.parts;
  if (parts === undefined || parts.length === 0) return message.content;
  const words: string[] = [];
  for (let index = parts.length - 1; index >= 0; index -= 1) {
    const part = parts[index];
    if (part === undefined) continue;
    if (part.type === 'text') words.unshift(part.text);
    else if (words.some((text) => text.trim() !== '')) break;
    else if (part.type !== 'thinking') words.length = 0;
  }
  return words.join('');
}

/** Markdown to the words a voice says. */
export function speakableMarkdown(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?(?:```|$)/g, ' ')
    .replace(/~~~[\s\S]*?(?:~~~|$)/g, ' ')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/<[^>\n]+>/g, ' ')
    .replace(/`([^`\n]*)`/g, '$1')
    .replace(/^\s{0,3}(?:#{1,6}\s+|>\s?|[-*+]\s+|\d+[.)]\s+)/gm, '')
    .replace(/^\s*(?:[-*_]\s*){3,}$/gm, ' ')
    .replace(/(\*\*|__|\*|_|~~)(?=\S)([^\n]*?\S)\1/g, '$2')
    .replace(/\|/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** The words to read aloud for a finished reply ('' when there is nothing to say). */
export function speakableReply(message: Message): string {
  return speakableMarkdown(lastWords(message));
}

/**
 * The reply in sentence-sized pieces, each short enough for every engine's speech synthesis (Chrome drops an utterance
 * that runs past about fifteen seconds): split at sentence ends, then at commas or spaces when one sentence is long.
 */
export function speechChunks(text: string, max = 220): string[] {
  const sentences = text.match(/[^.!?。！？]+(?:[.!?。！？]+["'”’)]*\s*|$)/g) ?? [text];
  const out: string[] = [];
  for (const raw of sentences) {
    let sentence = raw.trim();
    while (sentence.length > max) {
      const window = sentence.slice(0, max);
      const cut = Math.max(window.lastIndexOf(', '), window.lastIndexOf('; '), window.lastIndexOf(' '));
      const at = cut > max / 2 ? cut + 1 : max;
      out.push(sentence.slice(0, at).trim());
      sentence = sentence.slice(at).trim();
    }
    if (sentence !== '') out.push(sentence);
  }
  return out;
}
