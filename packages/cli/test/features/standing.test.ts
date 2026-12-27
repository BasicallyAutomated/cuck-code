/** A5.15 output styles and the system-prompt append, as the session's standing instructions. */
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BUILT_IN_STYLES,
  findStyle,
  loadStyles,
  parseStyleFile,
  standingBlock,
  StandingSender,
  type StyleFiles,
} from '../../src/features/standing.ts';

const files = (tree: Record<string, Record<string, string>>): StyleFiles => ({
  list: (folder) => Promise.resolve(Object.keys(tree[folder] ?? {})),
  // loadStyles joins with this platform's separator (`\u\a.md` on Windows).
  read: (file) => Promise.resolve(tree[path.dirname(file).replaceAll('\\', '/')]?.[path.basename(file)] ?? null),
});

describe('output styles', () => {
  it('parses front matter, takes the file name otherwise, and refuses an empty body', () => {
    expect(
      parseStyleFile('pirate.md', '---\nname: Pirate Talk\ndescription: arr\n---\nSpeak like a pirate.\n', 'user'),
    ).toEqual({
      name: 'pirate-talk',
      description: 'arr',
      text: 'Speak like a pirate.',
      source: 'user',
    });
    expect(parseStyleFile('plain.md', 'Just the text', 'project')?.name).toBe('plain');
    expect(parseStyleFile('empty.md', '---\nname: x\n---\n\n', 'user')).toBeNull();
  });

  it('loads the built-ins, then the person’s, then the project’s (the project wins a name)', async () => {
    const styles = await loadStyles(
      files({ '/u': { 'a.md': 'user a', 'b.md': 'user b' }, '/p': { 'b.md': 'project b' } }),
      { user: '/u', project: '/p' },
    );
    expect(styles.map((style) => style.name)).toEqual([...BUILT_IN_STYLES.map((style) => style.name), 'a', 'b']);
    expect(findStyle(styles, 'B')?.text).toBe('project b');
  });

  it('a file cannot replace a built-in style (default stays empty)', async () => {
    const styles = await loadStyles(files({ '/u': { 'concise.md': 'verbose please', 'default.md': 'x' } }), {
      user: '/u',
      project: '/p',
    });
    expect(findStyle(styles, 'concise')?.source).toBe('built-in');
    expect(findStyle(styles, 'default')?.text).toBe('');
  });
});

describe('the standing block', () => {
  const none = { style: null, append: null, directories: ['/w'], cwd: '/w' };

  it('is nothing when nothing was asked for', () => {
    expect(standingBlock(none)).toBeNull();
    expect(standingBlock({ ...none, style: BUILT_IN_STYLES[0] ?? null })).toBeNull();
  });

  it('carries the style, the person’s text, the folders and the working directory', () => {
    const concise = findStyle(BUILT_IN_STYLES, 'concise');
    const block = standingBlock({
      style: concise,
      append: 'Always answer in French.',
      directories: ['/w', '/docs'],
      cwd: '/w/src',
    });
    expect(block).toContain('Output style "concise"');
    expect(block).toContain('Always answer in French.');
    expect(block).toContain('/docs');
    expect(block).toContain('The working directory is /w/src');
  });
});

describe('StandingSender', () => {
  it('puts the block on the first message, then not again, and again when it changes or ends', () => {
    const sender = new StandingSender();
    expect(sender.wrap('hello', null)).toBe('hello');
    const first = sender.wrap('one', 'be brief');
    expect(first).toContain('be brief');
    expect(first.endsWith('one')).toBe(true);
    expect(sender.wrap('two', 'be brief')).toBe('two');
    expect(sender.wrap('three', 'be loud')).toContain('be loud');
    expect(sender.wrap('four', null)).toContain('no longer apply');
    expect(sender.wrap('five', null)).toBe('five');
  });
});
