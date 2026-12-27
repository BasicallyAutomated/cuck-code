/**
 * Instruction files in the terminal (A2.17): the folder's AGENTS.md, CLAUDE.md, rules and CLAUDE.local.md and the
 * person's own file load in Claude Code's precedence; `#user` writes the CLI's own file, never Claude Code's; the run
 * names the files it found before the first prompt.
 */
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseCliArgs } from '../src/args.ts';
import { addNote, cliInstructionSource, instructionFilesFor, parseQuickNote } from '../src/instructions.ts';
import { startRuntime } from '../src/runtime.ts';
import { testEnv } from './helpers.ts';

async function folders() {
  const base = await mkdtemp(path.join(tmpdir(), 'cli-instructions-'));
  const root = path.join(base, 'project');
  const config = path.join(base, 'config');
  const home = path.join(base, 'home');
  await mkdir(path.join(root, '.claude', 'rules'), { recursive: true });
  await mkdir(path.join(home, '.claude'), { recursive: true });
  return { base, root, config, home };
}

describe('A2.17 instruction files in the CLI', () => {
  it("loads the person's file, AGENTS.md, CLAUDE.md, rules and CLAUDE.local.md in that order", async () => {
    const { base, root, config, home } = await folders();
    try {
      await writeFile(path.join(home, '.claude', 'CLAUDE.md'), 'claude code user file');
      await writeFile(path.join(root, 'AGENTS.md'), 'agents');
      await writeFile(path.join(root, 'CLAUDE.md'), 'claude');
      await writeFile(path.join(root, '.claude', 'rules', 'style.md'), 'style');
      await writeFile(path.join(root, 'CLAUDE.local.md'), 'local');
      const source = await cliInstructionSource(root, config, home);
      const files = await instructionFilesFor(source);
      expect(files.map((file) => file.path.replaceAll('\\', '/'))).toEqual([
        '~/.claude/CLAUDE.md',
        'AGENTS.md',
        'CLAUDE.md',
        '.claude/rules/style.md',
        'CLAUDE.local.md',
      ]);
      // #user writes the CLI's own file (Claude Code's is only read), and from then on that one is the user file.
      const note = parseQuickNote('#user answer briefly');
      if (note === null) throw new Error('expected a note');
      expect((await addNote(source, note)).path).toBe(path.join(config, 'CLAUDE.md'));
      expect(await readFile(path.join(config, 'CLAUDE.md'), 'utf8')).toBe('- answer briefly\n');
      expect(await readFile(path.join(home, '.claude', 'CLAUDE.md'), 'utf8')).toBe('claude code user file');
      expect((await instructionFilesFor(source))[0]?.content).toBe('- answer briefly\n');
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });

  it('a project note goes to AGENTS.md when that is the only file (OpenCode projects)', async () => {
    const { base, root, config, home } = await folders();
    try {
      await writeFile(path.join(root, 'AGENTS.md'), '# Agents\n');
      const source = await cliInstructionSource(root, config, home);
      const note = parseQuickNote('# prefer small commits');
      if (note === null) throw new Error('expected a note');
      expect(await addNote(source, note)).toEqual({ path: 'AGENTS.md', created: false });
      expect(await readFile(path.join(root, 'AGENTS.md'), 'utf8')).toBe('# Agents\n- prefer small commits\n');
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });

  it('a run names the instruction files it found before the first prompt', async () => {
    const env = await testEnv();
    try {
      await writeFile(path.join(env.dir, 'AGENTS.md'), 'use tabs');
      const parsed = parseCliArgs(['--mock', '--mock-workspace', 'copy']);
      if (parsed.kind !== 'run') throw new Error('expected a run');
      const runtime = await startRuntime(parsed.options, {
        env: env.env,
        cwd: env.dir,
        confirm: null,
        latencyScale: 0,
      });
      env.cleanup.push(runtime.root);
      try {
        expect(runtime.notices).toContain('Instructions: AGENTS.md.');
      } finally {
        await runtime.dispose();
      }
    } finally {
      await env.dispose();
    }
  });
});
