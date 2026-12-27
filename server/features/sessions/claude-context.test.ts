/**
 * Engine parity (cc/areas-link): a Claude Code engine run is told the working policy, the project's own rules (a
 * conditional rule only by its paths) and AGENTS.md when the repo has no CLAUDE.md; never CLAUDE.md, which Claude
 * Code loads itself (the root's and each nested one).
 */
import { describe, expect, it } from 'vitest';
import type { InstructionSource } from '@cuckcode/agent-runtime/tools';
import { engineInstructionsText, rulePaths } from './claude-context.ts';

const APP = '.cuckcode';

function source(files: Readonly<Record<string, string>>): InstructionSource {
  return {
    read: (path) => Promise.resolve(files[path] ?? null),
    glob: (pattern) => {
      const root = pattern.replace(/\/\*\*\/\*\.md$/, '/');
      return Promise.resolve(
        Object.keys(files)
          .filter((path) => path.startsWith(root) && path.endsWith('.md'))
          .sort(),
      );
    },
    readUser: () => Promise.resolve(null),
    write: () => Promise.reject(new Error('read-only')),
  };
}

describe('the engine run’s project instructions', () => {
  const rules = {
    [`${APP}/rules/always.md`]: 'Always run the typecheck.',
    [`${APP}/rules/games.md`]:
      '---\npaths:\n  - "plugins/**"\n  - games/*.ts\n---\nGame rules: keep frames under 16ms.',
    [`${APP}/rules/inline.md`]: '---\npaths: ["apps/web/**"]\n---\nWeb rules.',
  };

  it('carries the policy, AGENTS.md without a CLAUDE.md, unconditional rules in full and conditional ones by path', async () => {
    const text = await engineInstructionsText(source({ 'AGENTS.md': 'Use pnpm.', ...rules }), APP, 'speed-first');
    expect(text).toContain('speed');
    expect(text).toContain('Use pnpm.');
    expect(text).toContain('Always run the typecheck.');
    expect(text).toContain(`${APP}/rules/games.md (applies to plugins/**, games/*.ts)`);
    expect(text).toContain(`${APP}/rules/inline.md (applies to apps/web/**)`);
    expect(text).not.toContain('keep frames under 16ms');
    expect(text).not.toContain('Web rules.');
  });

  it('never repeats AGENTS.md beside a CLAUDE.md, nor the CLAUDE.md Claude Code loads itself', async () => {
    const text = await engineInstructionsText(
      source({ 'CLAUDE.md': 'Root claude file.', 'AGENTS.md': 'Use pnpm.', ...rules }),
      APP,
      'thorough',
    );
    expect(text).not.toContain('Use pnpm.');
    expect(text).not.toContain('Root claude file.');
    expect(text).toContain('Always run the typecheck.');
  });

  it('reads `paths:` frontmatter in its three forms, and none', () => {
    expect(rulePaths('---\npaths: a/**\n---\nx').paths).toEqual(['a/**']);
    expect(rulePaths('---\npaths: [\'a\', "b"]\n---\nx').paths).toEqual(['a', 'b']);
    expect(rulePaths('---\npaths:\n  - a\n  - b\nother: 1\n---\nx').paths).toEqual(['a', 'b']);
    expect(rulePaths('---\ntitle: t\n---\nbody')).toEqual({ paths: null, body: 'body' });
    expect(rulePaths('no frontmatter').paths).toBeNull();
  });

  it('a rule cut to fit ends with the marker naming how much was kept and where the rest is', async () => {
    const long = Array.from({ length: 600 }, (_, i) => `Rule line ${String(i)} keeps the frame budget.`).join('\n');
    const text = await engineInstructionsText(source({ [`${APP}/rules/long.md`]: long }), APP, 'speed-first');
    expect(text).not.toContain('Rule line 599');
    expect(text).toMatch(
      new RegExp(
        `\\[cut: kept \\d+ of ${String(long.length)} characters; read the rest with the file tool at ${APP}/rules/long\\.md\\]`,
      ),
    );
  });

  it('an oversized AGENTS.md keeps its always section in full and indexes the rest by file line (D15)', async () => {
    const part = (n: number) => `## Part ${String(n)}\n\n${'Prose about the project.\n'.repeat(40)}\n`;
    const agents =
      `---\nalways: [Identity pins]\n---\n# Project\n\nAGENTS-START\n\n${Array.from({ length: 40 }, (_, n) => part(n)).join('')}` +
      "## Identity pins\n\nPIN-RULE: never unpin DB_USER.\n\n## Don'ts <!-- always -->\n\nDONT-RULE: no any.\n";
    const text = await engineInstructionsText(source({ 'AGENTS.md': agents }), APP, 'speed-first');
    expect(text).toContain('PIN-RULE: never unpin DB_USER.');
    expect(text).toContain('DONT-RULE: no any.');
    expect(text).toContain('AGENTS-START');
    expect(text).not.toContain('always: [Identity pins]');
    const line = agents.slice(0, agents.indexOf('## Part 39')).split('\n').length;
    expect(text).toContain(`- ## Part 39 (line ${String(line)}, `);
    expect(text).toMatch(
      /\[cut: kept \d+ of \d+ characters; read any section in the index with the file tool at AGENTS\.md, from the line the index gives\]/,
    );
  });
});
