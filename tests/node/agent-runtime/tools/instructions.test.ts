/** A2.17: instruction files load in Claude Code's precedence; `#` quick-add writes to the right file. */
import { describe, expect, it } from 'vitest';
import {
  createLazyInstructions,
  fileSystemInstructionSource,
  foldersOf,
  instructionBudget,
  loadInstructionSet,
  loadInstructions,
  matchesRule,
  parseFrontmatter,
  parseQuickNote,
  reachedPaths,
  quickAdd,
  renderInstructions,
  type InstructionSource,
} from '@cuckcode/agent-runtime/tools';
import { MemoryFs } from '../../../../packages/tool-host/src/memory/index.ts';

/** The host app's project folder under test (a made-up one: the runtime never names a product). */
const APP = { appFolder: '.acmecode' } as const;

function source(
  files: Record<string, string>,
  user: string | null = null,
): InstructionSource & { files: Record<string, string> } {
  return {
    files,
    read: (p) => Promise.resolve(files[p] ?? null),
    glob: (pattern) => {
      const prefix = pattern.slice(0, pattern.indexOf('**'));
      return Promise.resolve(
        Object.keys(files)
          .filter((p) => p.startsWith(prefix) && p.endsWith('.md'))
          .sort(),
      );
    },
    readUser: () => Promise.resolve(user === null ? null : { label: '~/.acme/CLAUDE.md', content: user }),
    appendUser: (line) => {
      user = `${user ?? ''}${line}\n`;
      return Promise.resolve('~/.acme/CLAUDE.md');
    },
    write: (p, c) => {
      files[p] = c;
      return Promise.resolve();
    },
  };
}

describe('A2.17 instruction files', () => {
  it('loads user, AGENTS.md, CLAUDE.md, rules and local in precedence order (the last wins)', async () => {
    const s = source(
      {
        'CLAUDE.md': 'claude says',
        'AGENTS.md': 'agents says',
        '.claude/rules/b.md': 'rule b',
        '.claude/rules/a.md': 'rule a',
        'CLAUDE.local.md': 'local says',
      },
      'user says',
    );
    const files = await loadInstructions(s, APP);
    expect(files.map((f) => [f.scope, f.path])).toEqual([
      ['user', '~/.acme/CLAUDE.md'],
      ['project', 'AGENTS.md'],
      ['project', 'CLAUDE.md'],
      ['rules', '.claude/rules/a.md'],
      ['rules', '.claude/rules/b.md'],
      ['local', 'CLAUDE.local.md'],
    ]);
    const text = renderInstructions(files);
    expect(text.indexOf('user says')).toBeLessThan(text.indexOf('local says'));
  });

  it("reads the rules of the host app's own folder, never another app's, and refuses a folder that is a path", async () => {
    const s = source({ '.acmecode/rules/a.md': 'ours', '.othercode/rules/b.md': 'theirs' });
    expect((await loadInstructions(s, APP)).map((f) => f.path)).toEqual(['.acmecode/rules/a.md']);
    expect((await loadInstructions(s, { appFolder: '.othercode' })).map((f) => f.path)).toEqual([
      '.othercode/rules/b.md',
    ]);
    for (const appFolder of ['../up', '.a/b', 'plain', '.']) {
      await expect(loadInstructions(s, { appFolder }), appFolder).rejects.toThrow('not an app folder');
    }
  });

  it('follows @imports inside the project, skips cycles and escapes', async () => {
    const s = source({
      'CLAUDE.md': 'top\n@docs/style.md\n@../secret.md\n```\n@docs/style.md\n```',
      'docs/style.md': 'style rules\n@../CLAUDE.md',
    });
    const [file] = await loadInstructions(s, APP);
    expect(file?.content).toContain('style rules');
    expect(file?.content.match(/style rules/g)).toHaveLength(1);
    expect(file?.content).not.toContain('secret');
    expect(file?.content).toContain('@docs/style.md\n```');
  });

  it('# quick-add appends to CLAUDE.md, else AGENTS.md, else creates CLAUDE.md; local and user go to their own', async () => {
    const both = source({ 'CLAUDE.md': 'a\n', 'AGENTS.md': 'b\n' });
    expect(await quickAdd(both, 'project', '# use pnpm')).toEqual({ path: 'CLAUDE.md', created: false });
    expect(both.files['CLAUDE.md']).toBe('a\n- use pnpm\n');
    const agents = source({ 'AGENTS.md': 'b\n' });
    expect((await quickAdd(agents, 'project', 'tabs')).path).toBe('AGENTS.md');
    const none = source({});
    expect(await quickAdd(none, 'project', 'first')).toEqual({ path: 'CLAUDE.md', created: true });
    expect(await quickAdd(none, 'local', 'mine')).toEqual({ path: 'CLAUDE.local.md', created: true });
    expect((await quickAdd(none, 'user', 'everywhere')).path).toContain('~/.acme');
    await expect(quickAdd(none, 'project', 'two\nlines')).rejects.toThrow('one line');
  });

  it('a `#` line is a note (project, #local, #user); a heading, several lines or an empty note is a message', () => {
    expect(parseQuickNote('# use pnpm')).toEqual({ scope: 'project', note: 'use pnpm' });
    expect(parseQuickNote('#local my machine has no GPU')).toEqual({ scope: 'local', note: 'my machine has no GPU' });
    expect(parseQuickNote('#USER always answer in English')).toEqual({
      scope: 'user',
      note: 'always answer in English',
    });
    // `#localhost` is a project note about localhost, not the local file.
    expect(parseQuickNote('#localhost is port 5173')).toEqual({ scope: 'project', note: 'localhost is port 5173' });
    expect(parseQuickNote('## Heading')).toBeNull();
    expect(parseQuickNote('# one\n# two')).toBeNull();
    expect(parseQuickNote('#')).toBeNull();
    expect(parseQuickNote('#local')).toBeNull();
    expect(parseQuickNote('fix # the bug')).toBeNull();
  });

  it('reads a project folder directly (rules nested, sorted), confined to it, and # writes into it', async () => {
    const fs = new MemoryFs(
      {
        'AGENTS.md': 'agents',
        '.claude/rules/z.md': 'rule z',
        '.claude/rules/deep/a.md': 'rule deep',
        '.claude/rules/notes.txt': 'not markdown',
        '.acmecode/rules/c.md': 'rule c',
        'CLAUDE.md': '@../outside.md\nclaude',
      },
      { outside: { '/outside.md': 'SECRET' } },
    );
    const source = fileSystemInstructionSource(fs);
    const files = await loadInstructions(source, APP);
    expect(files.map((file) => file.path)).toEqual([
      'AGENTS.md',
      'CLAUDE.md',
      '.claude/rules/deep/a.md',
      '.claude/rules/z.md',
      '.acmecode/rules/c.md',
    ]);
    expect(renderInstructions(files)).not.toContain('SECRET');
    expect(await source.read('missing.md')).toBeNull();
    expect(await source.read('.claude')).toBeNull();
    expect(await quickAdd(source, 'project', 'from the folder')).toEqual({ path: 'CLAUDE.md', created: false });
    expect(new TextDecoder().decode(await fs.readFile('CLAUDE.md'))).toBe(
      '@../outside.md\nclaude\n- from the folder\n',
    );
    expect(await quickAdd(source, 'local', 'mine')).toEqual({ path: 'CLAUDE.local.md', created: true });
    await expect(quickAdd(source, 'user', 'everywhere')).rejects.toThrow('no user instruction file');
  });
});

describe('frontmatter, budget and the lazy layer (areas)', () => {
  it('parses paths as an inline list, a block list or a scalar, and strips the block', () => {
    expect(parseFrontmatter('---\npaths: ["plugins/**", src/*.ts]\n---\nbody')).toEqual({
      paths: ['plugins/**', 'src/*.ts'],
      body: 'body',
    });
    expect(parseFrontmatter('---\ntitle: x\npaths:\n  - a/**\n  - "b/*.md"\n---\n\nbody').paths).toEqual([
      'a/**',
      'b/*.md',
    ]);
    expect(parseFrontmatter('---\npaths: a/**, b/**\n---\nx').paths).toEqual(['a/**', 'b/**']);
    expect(parseFrontmatter('---\ntitle: x\n---\nbody')).toEqual({ paths: null, body: 'body' });
    expect(parseFrontmatter('--- not closed\nbody').body).toBe('--- not closed\nbody');
    expect(matchesRule(['plugins/{tabletop,starfall}/**'], 'plugins/starfall/a.ts')).toBe(true);
    expect(matchesRule(['plugins/**'], 'pluginsx/a.ts')).toBe(false);
  });

  it('a glob names its literal folder; absolute and escaping paths are not reached', () => {
    expect(
      reachedPaths([
        { tool: 'glob', paths: [], input: { pattern: 'apps/server/**/*.ts' } },
        { tool: 'glob', paths: ['packages'], input: { pattern: 'ui/*.tsx', path: 'packages' } },
        { tool: 'read_file', paths: ['/etc/passwd', '../up.md', 'a/b.ts'] },
      ]),
    ).toEqual(['apps/server', 'packages', 'packages/ui', 'a/b.ts']);
    // A file's own name is not a folder to look in; a folder (hidden ones too) is.
    expect(foldersOf('a/b/x.ts')).toEqual(['a', 'a/b']);
    expect(foldersOf('apps/server')).toEqual(['apps', 'apps/server']);
    expect(foldersOf('a/.claude')).toEqual(['a', 'a/.claude']);
  });

  it('shares the start budget fairly and names what did not fit; lazy files beyond the budget are named, not dropped', async () => {
    const big = 'x'.repeat(50_000);
    const s = source({
      'AGENTS.md': 'small agents',
      'CLAUDE.md': big,
      'CLAUDE.local.md': big,
      'a/CLAUDE.md': `A-RULE ${'y'.repeat(30_000)}`,
      'a/b/CLAUDE.md': `B-RULE ${'z'.repeat(30_000)}`,
    });
    const set = await loadInstructionSet(s, { ...APP, budgetChars: 40_000 });
    expect(set.files.map((file) => file.path)).toEqual(['AGENTS.md', 'CLAUDE.md', 'CLAUDE.local.md']);
    expect(set.files[0]?.truncated).toBeUndefined();
    expect(set.files[1]?.truncated).toBe(true);
    expect(set.usedChars).toBeLessThanOrEqual(28_000 + 500);
    const lazy = createLazyInstructions({ ...APP, source: () => Promise.resolve(s), budgetChars: () => 29_000 });
    const session = { id: 's1' } as Parameters<typeof lazy.notices>[0];
    const notices = (
      await lazy.notices(session, [{ tool: 'read_file', paths: ['a/b/x.ts'] }], new AbortController().signal)
    ).join('\n');
    // What is left of the budget takes the outer file, cut and marked; the inner one is named, never dropped silently.
    expect(notices).toContain('A-RULE');
    expect(notices).toContain('read the rest with the file tool at a/CLAUDE.md]');
    expect(notices).not.toContain('B-RULE');
    expect(notices).toContain('NOT loaded');
    expect(notices).toContain('- a/b/CLAUDE.md');
    expect(
      await lazy.notices(session, [{ tool: 'read_file', paths: ['a/b/y.ts'] }], new AbortController().signal),
    ).toEqual([]);
    expect(instructionBudget(1_000_000)).toBe(600_000);
    expect(instructionBudget(null)).toBe(120_000);
  });
});
