import { describe, expect, it } from 'vitest';
import { baselineCommand, copyKeys, freeKey, removeCopyBlock, sectionCopyBlock } from './gallery.ts';
import { appendToStringArray } from './text.ts';

const COPY = [
  'export const gallery = {',
  "  title: 'Component gallery',",
  '  toolbar: {',
  "    label: 'Gallery preview',",
  '  },',
  '  /** The chat kit. */',
  '  chatKit: {',
  "    title: 'Chat kit',",
  '    demoThing: {',
  "      caption: 'DemoThing',",
  '    },',
  '    // @gen:gallery-copy:chat-kit',
  '  },',
  '  // @gen:gallery-copy',
  '} as const;',
  '',
].join('\n');

describe('gallery copy', () => {
  it('reads the keys of a block and finds the block holding a section anchor', () => {
    expect([...copyKeys(COPY, [])]).toEqual(['title', 'toolbar', 'chatKit']);
    expect([...copyKeys(COPY, ['chatKit'])]).toEqual(['title', 'demoThing']);
    expect(sectionCopyBlock(COPY, 'chat-kit')).toBe('chatKit');
    expect(sectionCopyBlock(COPY, 'chat')).toBeUndefined();
  });

  it('namespaces a taken key instead of refusing it', () => {
    expect(freeKey(copyKeys(COPY, []), 'toolbar', 'Specimen')).toBe('toolbarSpecimen');
    expect(freeKey(new Set(['toolbar', 'toolbarSpecimen']), 'toolbar', 'Specimen')).toBe('toolbarSpecimen2');
    expect(freeKey(copyKeys(COPY, ['chatKit']), 'toolbar', 'Specimen')).toBe('toolbar');
  });

  it('removes a nested block, and a top-level one with its JSDoc', () => {
    const nested = removeCopyBlock(COPY, ['chatKit', 'demoThing']);
    expect(nested).not.toContain('demoThing');
    expect(nested).toContain('    // @gen:gallery-copy:chat-kit');
    const top = removeCopyBlock(COPY, ['chatKit']);
    expect(top).not.toMatch(/chat kit|chatKit/i);
    expect(top).toContain('  // @gen:gallery-copy');
    expect(removeCopyBlock(COPY, ['missing'])).toBe(COPY);
  });

  it('prints a baseline command whose -g matches only that section', () => {
    expect(baselineCommand('navigation')).toContain('-g "screenshot: navigation section"');
    expect('screenshot: overlays-navigation section').not.toContain('screenshot: navigation section');
  });
});

describe('FEATURES placement', () => {
  it('inserts after a given id, and names the ids when it is unknown', () => {
    const config = "export const FEATURES = ['a', 'b'] as const;\n";
    expect(appendToStringArray(config, 'FEATURES', 'c', 'f.ts', 'a')).toContain("['a', 'c', 'b']");
    expect(() => appendToStringArray(config, 'FEATURES', 'c', 'f.ts', 'z')).toThrow(/no 'z' \(it lists a, b\)/);
  });
});
