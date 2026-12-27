/** The owner's quoted messages leave comments and docs; what runs, labels and the reason a thing exists stay. */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { ownerWordsLeft, recordMarksLeft, withoutOwnerWords, withoutRecordMarks } from './owner-words.ts';

/** Kept apart from the quotations, so this file holds none itself. */
const DAY = 'owner 2026-12-11';
const ts = (text: string): string => withoutOwnerWords('a.ts', text);

describe('the owner’s words', () => {
  it('takes a quotation out and keeps the day, on one line or over several', () => {
    expect(ts(`// The order is kept (${DAY}: "please paint the shed door blue"): by hand`)).toBe(
      `// The order is kept (${DAY}): by hand`,
    );
    expect(ts(`/**\n * A door’s colour (${DAY}: "why is the shed\n * door not blue?"). It goes on.\n */`)).toBe(
      `/**\n * A door’s colour (${DAY}). It goes on.\n */`,
    );
    expect(withoutOwnerWords('a.md', `The ${DAY}: "There is no blue door here?" Three answer it.`)).toBe(
      `The ${DAY}. Three answer it.`,
    );
  });

  it('leaves labels, code, code blocks and passages that name nobody', () => {
    for (const text of [
      '// "Jump to your last message" (owner 2026-12-21): the corner shows it',
      '// Owner 2026-12-21: the "Stop" button',
      'const said = "the owner asked for every one of these words";',
      '// It answers "no such file or directory here" when gone',
      '// It runs its owner’s tests, unless the note says "No test for this one: why"',
    ])
      expect(ts(text)).toBe(text);
    const block = '```\nowner: "a value of four words"\n```';
    expect(withoutOwnerWords('a.md', block)).toBe(block);
  });

  it('never changes a line that is not a comment, whatever the comments hold', () => {
    const code = fc.constantFrom('const a = 1;', "run('x');", '}', '');
    const comment = fc
      .tuple(fc.constantFrom('// owner 2026-01-02: ', '// ', '// the owner '), fc.string({ maxLength: 60 }))
      .map(([start, rest]) => `${start}${rest.replace(/[\n\r\u2028\u2029]/g, ' ')}`);
    fc.assert(
      fc.property(fc.array(fc.oneof(code, comment), { maxLength: 12 }), (lines) => {
        const runs = (text: string): string[] => text.split('\n').filter((line) => !line.trimStart().startsWith('//'));
        expect(runs(ts(lines.join('\n')))).toEqual(runs(lines.join('\n')));
      }),
    );
  });

  it('says where one is left', () => {
    expect(ownerWordsLeft(`a\nit('x (${DAY}: "make the shed door blue")')`)).toEqual([2]);
    expect(ownerWordsLeft('// owner 2026-12-11: the "Stop" button')).toEqual([]);
  });
});

describe('the marks of private records', () => {
  const marks = (text: string, file = 'a.ts'): string => withoutRecordMarks(file, text);
  const ID = '28c0' + '3541';

  it('keeps the day a thing was decided, not who or at what time', () => {
    for (const [from, to] of [
      ['// The order is kept (owner 2026-12-11): by hand', '// The order is kept (2026-12-11): by hand'],
      ['// Owner 2026-12-21: the "Stop" button', '// 2026-12-21: the "Stop" button'],
      ['// No password is allowed (owner 2026-11-17, 22:45).', '// No password is allowed (2026-11-17).'],
      ['// Kept (the owner, 2026-11-20: use it)', '// Kept (2026-11-20: use it)'],
      ['// The switch (owner decision 2026-11-24) stays', '// The switch (decided 2026-11-24) stays'],
      ['// Owner decision 2026-12-04: the hub vouches', '// Decided 2026-12-04: the hub vouches'],
      ['/**\n * Kept (owner\n * 2026-12-11): by hand\n */', '/**\n * Kept\n * (2026-12-11): by hand\n */'],
    ] as const)
      expect(marks(from)).toBe(to);
    expect(marks('A chat (owner 2026-11-24) opens.', 'a.md')).toBe('A chat (2026-11-24) opens.');
  });

  it('takes out the ids of chats, turns, rooms and reports', () => {
    expect(marks(`// On the server, session ${ID}, all of them waited (2026-11-25)`)).toBe(
      '// On the server, one session, all of them waited (2026-11-25)',
    );
    expect(marks(`// Never stranded (issue ${ID}, 2026-12-19)`)).toBe('// Never stranded (one issue, 2026-12-19)');
    expect(marks(`// (2026-12-14 turn\n// ${ID}, whose nudge)`)).toBe('// (2026-12-14 one turn,\n// whose nudge)');
  });

  it('writes a day the same way in code as in prose, so a message and its test agree', () => {
    expect(marks(`it('one way in (${DAY})', () => {`)).toBe(`it('one way in (2026-12-11)', () => {`);
    expect(marks(`{"title": "One way in (${DAY})"}`, 'a.json')).toBe('{"title": "One way in (2026-12-11)"}');
  });

  it('keeps a link to a heading going to it', () => {
    const page = '## Chats (owner 2026-11-24)\n\nSee [chats](#chats-owner-2026-11-24).';
    expect(marks(page, 'a.md')).toBe('## Chats (2026-11-24)\n\nSee [chats](#chats-2026-11-24).');
  });

  it('leaves ids in code, words and commits alone', () => {
    for (const text of [
      `const said = 'session ${ID}';`,
      '// The owner of the file may change it; its session deadbeef is a word of the test',
      '// Red on the base before the change (c9299b47)',
    ])
      expect(marks(text)).toBe(text);
  });

  it('says where one is left, in code too, and never leaves one in a comment', () => {
    expect(recordMarksLeft('a.ts', `a\nit('x (${DAY})')\n// session ${ID}`)).toEqual([2, 3]);
    const day = fc.constantFrom('2026-11-17', '2026-12-24');
    const who = fc.constantFrom('owner', 'Owner', 'the owner,', 'owner decision', 'owner,');
    fc.assert(
      fc.property(who, day, fc.constantFrom(')', ': why', ', 22:45)', '; more'), (name, date, end) => {
        expect(recordMarksLeft('a.ts', marks(`// Kept (${name} ${date}${end}`))).toEqual([]);
      }),
    );
  });
});
