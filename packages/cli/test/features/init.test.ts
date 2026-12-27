/**
 * `/init` in the terminal (A2.26), through the real slash command and the real tool host on a folder: it proposes
 * without writing, commands ask before they run (and plan mode runs none), the review keeps, drops and edits items,
 * `/init apply` writes exactly what was kept, an existing CLAUDE.md stays byte-identical, `.env` is never read, and
 * `/init --refresh` proposes only the differences.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { commands } from '@cuckcode/ui/commands';
import type { PermissionRequest } from '../../../tool-host/src/protocol/permissions.ts';
import { PROJECT_DIR } from '../../src/brand.ts';
import { DEFAULT_SETTINGS } from '../../src/config.ts';
import { DirectoryHost } from '../../src/features/directories.ts';
import { parseInitCommand } from '../../src/features/init.ts';
import { createLocalHost, parseToolRules } from '../../src/host.ts';
import type { Runtime } from '../../src/runtime.ts';
import { runSlash } from '../../src/tui/commands.ts';
import { testEnv } from '../helpers.ts';

const SECRET = 'sk-live-init-test-0123456789abcdef';
const CLAUDE_MD = '# House rules\n\nNever touch the generated folder.\n';

async function project(root: string): Promise<void> {
  await mkdir(path.join(root, 'src', 'lib'), { recursive: true });
  await writeFile(
    path.join(root, 'package.json'),
    JSON.stringify({
      name: 'demo',
      scripts: { test: 'node -e "process.exit(0)"', build: 'node -e "process.exit(3)"' },
    }),
  );
  await writeFile(path.join(root, 'CLAUDE.md'), CLAUDE_MD);
  await writeFile(path.join(root, '.env'), `API_KEY=${SECRET}\n`);
  await writeFile(path.join(root, 'src', 'index.ts'), "export { add } from './lib/math.ts';\n");
  await writeFile(path.join(root, 'src', 'lib', 'math.ts'), 'export const add = (a: number, b: number) => a + b;\n');
}

async function session(root: string, stateDir: string, mode: 'ask' | 'plan') {
  const options = {
    settings: DEFAULT_SETTINGS,
    mode,
    allowBypass: false,
    rules: parseToolRules([], []),
    auditFile: null,
  } as const;
  const local = new DirectoryHost({
    primary: await createLocalHost({ ...options, root }),
    primaryRoot: root,
    open: (folder) => createLocalHost({ ...options, root: folder }),
  });
  const asked: string[] = [];
  local.setController((request: PermissionRequest) => {
    asked.push(request.target);
    return Promise.resolve('allow_once');
  });
  const runtime = {
    local,
    projectRoot: root,
    root,
    paths: { stateDir },
    session: { record: { projectId: 'project-1' } },
    connection: { mock: true, server: 'mock' },
  } as unknown as Runtime;
  const lines: string[] = [];
  const ctx = {
    runtime,
    print: (text: string) => void lines.push(text),
    clear: () => undefined,
    showTranscript: () => undefined,
    refresh: () => undefined,
    exit: () => undefined,
    signal: new AbortController().signal,
  };
  return { local, asked, lines, ctx, last: () => lines.at(-1) ?? '' };
}

/** The number `/init` gave the item writing `file`, from the listing it printed. */
function numberOf(listing: string, file: string): number {
  const line = listing.split('\n').find((entry) => entry.endsWith(`→ ${file}`));
  const match = /^\s*(\d+)\./.exec(line ?? '');
  if (match === null) throw new Error(`no item writes ${file} in:\n${listing}`);
  return Number(match[1]);
}

const knowledge = (name: string) => `${PROJECT_DIR}/knowledge/${name}`;

describe('/init in the CLI (A2.26)', () => {
  it('is on the cli surface under both aliases, and parses its review steps', () => {
    const definition = commands.get('project.init');
    expect(definition?.surfaces).toContain('cli');
    expect(commands.resolve('init')?.id).toBe('project.init');
    expect(commands.resolve('firstdate')?.id).toBe('project.init');
    expect(parseInitCommand([])).toEqual({ action: 'propose', depth: 'standard', refresh: false, run: true });
    expect(parseInitCommand(['deep', '--refresh', '--no-run'])).toEqual({
      action: 'propose',
      depth: 'deep',
      refresh: true,
      run: false,
    });
    expect(parseInitCommand(['drop', '2,3', '5'])).toEqual({ action: 'drop', items: [2, 3, 5] });
    // NEGATIVE CONTROL: anything else is a usage line, never a proposal.
    expect(parseInitCommand(['nonsense']).action).toBe('usage');
    expect(parseInitCommand(['drop', 'x']).action).toBe('usage');
    expect(parseInitCommand(['edit', '1', '2']).action).toBe('usage');
  });

  it('proposes without writing, asks before each command, applies only what was kept, and refreshes by difference', async () => {
    const env = await testEnv();
    const root = path.join(env.dir, 'demo');
    await mkdir(root);
    await project(root);
    const state = path.join(env.dir, 'state');
    const { asked, lines, ctx, last, local } = await session(root, state, 'ask');
    try {
      await runSlash('/init apply', ctx);
      expect(last()).toContain('No /init proposal to review');

      await runSlash('/init', ctx);
      const listing = last();
      expect(listing).toContain('/init proposes');
      // Each command asked first (through the session's own prompt) and ran: the test passes, the build does not.
      expect(asked).toEqual(['npm run build', 'npm run test']);
      expect(listing).toMatch(/npm run test \(proven\)/);
      expect(listing).toMatch(/npm run build \(exited 3\)/);
      expect(listing).toContain('Instruction files kept as they are: CLAUDE.md');
      // CLAUDE.md exists, so no project instruction file is proposed; nothing is written yet.
      expect(listing).not.toMatch(/→ AGENTS\.md/);
      await expect(readFile(path.join(root, knowledge('brief.md')), 'utf8')).rejects.toThrow();
      expect(lines.join('\n')).not.toContain(SECRET);

      const brief = numberOf(listing, knowledge('brief.md'));
      const glossary = numberOf(listing, knowledge('glossary.md'));
      const onboarding = numberOf(listing, knowledge('onboarding.md'));
      await runSlash(`/init show ${String(brief)}`, ctx);
      expect(last()).toContain('demo');
      await runSlash(`/init drop ${String(glossary)}`, ctx);
      expect(last()).toContain(`[drop] create Glossary`);
      await runSlash('/init drop 99', ctx);
      expect(last()).toContain('There is no item 99');

      await runSlash(`/init edit ${String(onboarding)}`, ctx);
      const draft = /is in (.+?): edit it/.exec(last())?.[1] ?? '';
      expect(draft.startsWith(path.join(state, 'init-drafts'))).toBe(true);
      await writeFile(draft, '# Welcome, as the person wrote it\n');
      const proposedBrief =
        (await runSlash(`/init show ${String(brief)}`, ctx), last().split('\n').slice(1).join('\n'));

      await runSlash('/init apply', ctx);
      expect(last()).toContain('/init wrote');
      // The edit is written as edited, the kept item as proposed.
      expect(await readFile(path.join(root, knowledge('onboarding.md')), 'utf8')).toBe(
        '# Welcome, as the person wrote it\n',
      );
      expect(await readFile(path.join(root, knowledge('brief.md')), 'utf8')).toBe(proposedBrief);
      // The dropped item is not written; the kept ones are; CLAUDE.md is byte-identical.
      await expect(readFile(path.join(root, knowledge('glossary.md')), 'utf8')).rejects.toThrow();
      expect(await readFile(path.join(root, knowledge('commands.md')), 'utf8')).toContain('npm run test');
      expect(await readFile(path.join(root, 'CLAUDE.md'), 'utf8')).toBe(CLAUDE_MD);
      const manifest = JSON.parse(await readFile(path.join(root, knowledge('manifest.json')), 'utf8')) as {
        files: Record<string, string>;
      };
      expect(Object.keys(manifest.files)).toContain(knowledge('brief.md'));
      expect(Object.keys(manifest.files)).not.toContain(knowledge('glossary.md'));
      for (const file of Object.keys(manifest.files)) {
        expect(await readFile(path.join(root, file), 'utf8')).not.toContain(SECRET);
      }
      // The review is used up.
      await runSlash('/init apply', ctx);
      expect(last()).toContain('No /init proposal to review');

      // A refresh proposes only differences: the dropped glossary again, never what was written and is unchanged.
      await runSlash('/init --refresh', ctx);
      const refreshed = last();
      expect(numberOf(refreshed, knowledge('glossary.md'))).toBeGreaterThan(0);
      expect(refreshed).not.toContain(`→ ${knowledge('brief.md')}`);
      expect(refreshed).not.toContain(`→ ${knowledge('commands.md')}`);
      await runSlash('/init cancel', ctx);
      expect(last()).toContain('nothing was written');

      // A hand edit since /init wrote it is a conflict: shown, and it starts dropped so it never applies by itself.
      await writeFile(path.join(root, knowledge('commands.md')), '# my own commands\n');
      await runSlash('/init --refresh --no-run', ctx);
      expect(last()).toMatch(new RegExp(`\\[drop\\] conflict .*→ ${knowledge('commands.md').replaceAll('.', '\\.')}`));
      expect(last()).toContain('not run: --no-run');
      await runSlash('/init apply', ctx);
      expect(await readFile(path.join(root, knowledge('commands.md')), 'utf8')).toBe('# my own commands\n');

      // NEGATIVE CONTROL: --no-run asked nothing (the two runs with commands asked twice each).
      expect(asked).toEqual(['npm run build', 'npm run test', 'npm run build', 'npm run test']);
    } finally {
      await local.dispose();
      await env.dispose();
    }
  }, 60_000);

  it('runs no command in plan mode: none is asked, none is proven', async () => {
    const env = await testEnv();
    const root = path.join(env.dir, 'demo');
    await mkdir(root);
    await project(root);
    const { asked, ctx, last, local } = await session(root, path.join(env.dir, 'state'), 'plan');
    try {
      await runSlash('/firstdate', ctx);
      expect(asked).toEqual([]);
      expect(last()).toMatch(/npm run test \(exited null\)|npm run test \(not proven\)/);
      expect(last()).not.toContain('(proven)');
    } finally {
      await local.dispose();
      await env.dispose();
    }
  }, 60_000);
});
