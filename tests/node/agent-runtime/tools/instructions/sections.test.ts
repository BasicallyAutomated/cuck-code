/**
 * D15: an instruction file's sections (levels 1–3) with their lines, character ranges and the always flag, the pure
 * half of "never cut an oversized file at its start only". Each rule has a negative control: a heading the parser
 * must NOT take (a fenced block, level 4, no space after `#`, the frontmatter), and a section that is not always.
 */
import { describe, expect, it } from 'vitest';
import { ALWAYS_MARKER, instructionSections } from '@cuckcode/agent-runtime/instructions';

const lines = (...rows: string[]): string => rows.join('\n');

describe('instructionSections', () => {
  it('lists headings 1–3 with their lines, and a section holds its deeper headings', () => {
    const text = lines('# Root', 'intro', '## A', 'a text', '### A1', 'a1 text', '## B', 'b text');
    const sections = instructionSections(text);
    expect(sections.map((one) => [one.heading, one.level, one.line])).toEqual([
      ['Root', 1, 1],
      ['A', 2, 3],
      ['A1', 3, 5],
      ['B', 2, 7],
    ]);
    const [root, a, a1, b] = sections;
    expect(root?.end).toBe(text.length); // the level-1 section runs to the end
    expect(text.slice(a?.start, a?.end)).toBe('## A\na text\n### A1\na1 text\n');
    expect(text.slice(a1?.start, a1?.end)).toBe('### A1\na1 text\n');
    expect(text.slice(b?.start, b?.end)).toBe('## B\nb text');
    expect(sections.every((one) => one.chars === one.end - one.start)).toBe(true);
  });

  it('flags a section always by its marker or by the frontmatter, and nothing else', () => {
    const text = lines(
      '---',
      'always: [Don’ts, "Deployment"]',
      '---',
      '# Hub',
      `## Identity pins ${ALWAYS_MARKER}`,
      'pins',
      '## Code',
      '## deployment',
      '## Don’ts <!--ALWAYS-->',
      '## Notes',
    );
    const sections = instructionSections(text);
    expect(sections.map((one) => [one.heading, one.always])).toEqual([
      ['Hub', false],
      ['Identity pins', true],
      ['Code', false], // control: an ordinary section
      ['deployment', true], // named in the frontmatter (case ignored)
      ['Don’ts', true],
      ['Notes', false],
    ]);
    expect(sections[1]?.line).toBe(5); // lines count the frontmatter
    expect(text.slice(sections[1]?.start, sections[1]?.end)).toBe(`## Identity pins ${ALWAYS_MARKER}\npins\n`);
  });

  it('reads a block-list `always:`', () => {
    const text = lines(
      '---',
      'always:',
      '  - Pins',
      '  - Rules',
      'paths: src/**',
      '---',
      '## Pins',
      '## Rules',
      '## Other',
    );
    expect(instructionSections(text).map((one) => one.always)).toEqual([true, true, false]);
  });

  it('takes no heading inside a fenced block, at level 4, without a space, or in the frontmatter (negative controls)', () => {
    const text = lines(
      '---',
      '# not a heading: frontmatter',
      '---',
      '## Real',
      '```sh',
      '# a shell comment',
      '```',
      '~~~',
      '## inside tildes',
      '~~~',
      '#### Deep',
      '#tag',
      '    # indented code',
      '## Closing ##',
    );
    expect(instructionSections(text).map((one) => one.heading)).toEqual(['Real', 'Closing']);
  });

  it('keeps character ranges exact with CRLF line ends', () => {
    const text = '# One\r\nbody\r\n## Two\r\nmore\r\n';
    const [one, two] = instructionSections(text);
    expect(one?.heading).toBe('One');
    expect(two?.heading).toBe('Two');
    expect(text.slice(two?.start, two?.end)).toBe('## Two\r\nmore\r\n');
    expect(instructionSections('no headings at all\n')).toEqual([]);
  });
});
