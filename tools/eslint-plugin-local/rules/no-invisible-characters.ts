/**
 * local/no-invisible-characters — Trojan Source (CVE-2021-42574) and invisible-text tricks: characters
 * that render as nothing can make code read differently from how it runs, or smuggle hidden text.
 * Write them as `\u` escapes when a string genuinely needs one (e.g. a ZWJ emoji sequence).
 *
 * Port of the house `Literal[raw=…]` / `TemplateElement[value.raw=…]` selectors, widened to the
 * whole source text (comments and JSX text are where reordering attacks usually hide) and to every
 * Unicode Default_Ignorable_Code_Point, which covers:
 *  - bidi controls (U+202A–202E, U+2066–2069, U+061C, LRM/RLM) — reordering;
 *  - zero-width and format characters (ZWNJ/ZWJ, word joiner, invisible operators, U+206A–206F, CGJ,
 *    soft hyphen, Mongolian variation selectors, Khmer U+17B4/17B5);
 *  - Hangul fillers (U+115F, U+1160, U+3164, U+FFA0) — valid, invisible IDENTIFIER characters
 *    (the "invisible backdoor": a U+3164 variable destructured next to a real one);
 *  - tag characters U+E0000–E007F ("ASCII smuggling" of hidden prompt text) and variation selectors
 *    U+FE00–FE0D / U+E0100–E01EF (data hidden behind an emoji).
 * Not reported here: U+FE0E / U+FE0F (text / emoji presentation, part of ordinary emoji) and the
 * whitespace-like U+180E, U+200B, U+FEFF, which core `no-irregular-whitespace` (configured strict)
 * reports, so each character is reported once.
 */
import { defineRule, type RuleContext } from '../rule.ts';

const IGNORABLE = /\p{Default_Ignorable_Code_Point}/gu;
const NOT_REPORTED: ReadonlySet<number> = new Set([0xfe0e, 0xfe0f, 0x180e, 0x200b, 0xfeff]);

export default defineRule<readonly []>({
  meta: {
    type: 'problem',
    docs: {
      description: 'No invisible formatting, filler, tag or bidi control characters in source; use \\u escapes.',
    },
    schema: [],
    messages: {
      invisible: 'Invisible/bidi control character U+{{code}} in source; write it as a {{escape}} escape.',
    },
  },
  create(context: RuleContext<readonly []>) {
    return {
      Program() {
        const { text } = context.sourceCode;
        for (const match of text.matchAll(IGNORABLE)) {
          const codePoint = match[0].codePointAt(0) ?? 0;
          if (NOT_REPORTED.has(codePoint)) continue;
          const code = codePoint.toString(16).toUpperCase().padStart(4, '0');
          const escape = codePoint > 0xffff ? `\\u{${code}}` : `\\u${code}`;
          const start = context.sourceCode.getLocFromIndex(match.index);
          const end = context.sourceCode.getLocFromIndex(match.index + match[0].length);
          context.report({ loc: { start, end }, messageId: 'invisible', data: { code, escape } });
        }
      },
    };
  },
});
