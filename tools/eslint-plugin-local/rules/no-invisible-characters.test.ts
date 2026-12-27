import { char, ruleTester } from '../test-utils.ts';
import rule from './no-invisible-characters.ts';

// Raw characters are built at runtime so this file itself stays clean.
const RLO = char(0x202e);
const LRI = char(0x2066);
const PDI = char(0x2069);
const ZWJ = char(0x200d);
const SHY = char(0x00ad);
const HANGUL_FILLER = char(0x3164);
const TAG_A = char(0xe0041);
const TAG_B = char(0xe0042);

const at = (code: string) => ({ messageId: 'invisible', data: { code, escape: `\\u${code}` } });
const astral = (code: string) => ({ messageId: 'invisible', data: { code, escape: `\\u{${code}}` } });

ruleTester().run('no-invisible-characters', rule, {
  valid: [
    "const s = '\\u202E';",
    "const family = '\\u{1F468}\\u200D\\u{1F469}';",
    "const smuggled = '\\u{E0041}';",
    "const plain = 'abc'; // comment",
    // Emoji presentation selectors are part of ordinary emoji.
    `const heart = '${char(0x2764)}${char(0xfe0f)}';`,
    `const text = '${char(0x2764)}${char(0xfe0e)}';`,
    // Whitespace-like invisibles are core no-irregular-whitespace's job.
    `const z = 'a${char(0x200b)}b';`,
    `const bom = 'a${char(0xfeff)}b';`,
  ],
  invalid: [
    {
      code: `const isAdmin = false; /*${RLO} } ${LRI}if (isAdmin)${PDI} ${LRI} begin admins only */`,
      errors: [{ ...at('202E'), line: 1, column: 26 }, at('2066'), at('2069'), at('2066')],
    },
    { code: `const s = 'a${ZWJ}b';`, errors: [at('200D')] },
    { code: `const t = \`x${SHY}y\`;`, errors: [at('00AD')] },
    { code: `const a = <p>hi${RLO}</p>;`, errors: [at('202E')] },
    { code: `const x${ZWJ} = 1;`, errors: 1 },
    {
      // The "invisible backdoor": a Hangul-filler identifier destructured next to a real one.
      code: `function f(q: Record<string, string>) { const { timeout, ${HANGUL_FILLER} } = q; return [timeout, ${HANGUL_FILLER}]; }`,
      errors: [at('3164'), at('3164')],
    },
    // ASCII smuggling: tag characters carry hidden text, in strings and comments alike.
    { code: `const s = 'a${TAG_A}${TAG_B}b';`, errors: [astral('E0041'), astral('E0042')] },
    { code: `// note${TAG_A}\nconst s = 1;`, errors: [astral('E0041')] },
    {
      code: `const s = '${char(0x206a)}${char(0x034f)}${char(0x115f)}${char(0x1160)}${char(0xffa0)}${char(0x17b4)}${char(0x180b)}';`,
      errors: [at('206A'), at('034F'), at('115F'), at('1160'), at('FFA0'), at('17B4'), at('180B')],
    },
    // Variation selectors other than the presentation pair can encode hidden bytes after an emoji.
    { code: `const s = 'x${char(0xfe01)}${char(0xe0100)}';`, errors: [at('FE01'), astral('E0100')] },
  ],
});
