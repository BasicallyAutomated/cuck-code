/** A5.15 through the real entry points: the flags, the new settings, `env`, and the slash commands. */
import { mkdir, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { commands } from '@cuckcode/ui/commands';
import { parseCliArgs } from '../../src/args.ts';
import { DirectoryHost } from '../../src/features/directories.ts';
import { prepareExtras, standingPrompt } from '../../src/features/session.ts';
import { BUILT_IN_STYLES } from '../../src/features/standing.ts';
import { main } from '../../src/main.ts';
import { DEFAULT_SETTINGS } from '../../src/config.ts';
import type { Runtime } from '../../src/runtime.ts';
import { runSlash } from '../../src/tui/commands.ts';
import { captureIo, testEnv } from '../helpers.ts';
import type { RunOptions } from '../../src/args.ts';
import type { LocalHost } from '../../src/host.ts';

describe('the flags', () => {
  it('parses --add-dir (repeatable), --output-style and the append flags; refuses both appends', () => {
    const parsed = parseCliArgs([
      '--add-dir',
      '/a',
      '--add-dir',
      '/b',
      '--output-style',
      'concise',
      '--append-system-prompt',
      'hi',
      '-p',
      'go',
    ]);
    expect(parsed.kind).toBe('run');
    if (parsed.kind !== 'run') return;
    expect(parsed.options).toMatchObject({
      addDirs: ['/a', '/b'],
      outputStyle: 'concise',
      appendSystemPrompt: 'hi',
      appendSystemPromptFile: null,
    });
    // NEGATIVE CONTROL
    expect(() => parseCliArgs(['--append-system-prompt', 'a', '--append-system-prompt-file', 'f', '-p', 'x'])).toThrow(
      /not both/,
    );
    expect(parseCliArgs(['-p', 'x']).kind).toBe('run');
  });

  it('a run with a folder that is not one, or a style that does not exist, exits 2 before anything runs', async () => {
    const env = await testEnv();
    try {
      const nofolder = captureIo(env.env, env.dir);
      expect(await main(['--mock', '--add-dir', path.join(env.dir, 'missing'), '-p', 'hi'], nofolder)).toBe(2);
      expect(nofolder.stderrText()).toContain('is not a folder');
      const nostyle = captureIo(env.env, env.dir);
      expect(await main(['--mock', '--output-style', 'nope', '-p', 'hi'], nostyle)).toBe(2);
      expect(nostyle.stderrText()).toContain('No output style "nope". Available: default, concise');
      // NEGATIVE CONTROL: the same run with real values answers.
      const folder = path.join(env.dir, 'more');
      await mkdir(folder);
      const ok = captureIo(env.env, env.dir);
      expect(await main(['--mock', '--add-dir', folder, '--output-style', 'concise', '-p', 'hi'], ok)).toBe(0);
    } finally {
      await env.dispose();
    }
  });
});

describe('settings and env', () => {
  it('outputStyle and statusLine are settings of the person’s own files, never the project’s', async () => {
    const env = await testEnv();
    try {
      const io = captureIo(env.env, env.dir);
      expect(await main(['config', 'set', 'outputStyle', 'concise'], io)).toBe(0);
      expect(await main(['config', 'set', 'statusLine', 'echo hi'], io)).toBe(0);
      const refused = captureIo(env.env, env.dir);
      expect(await main(['config', 'set', 'statusLine', 'echo hi', '--project'], refused)).toBe(2);
      const get = captureIo(env.env, env.dir);
      expect(await main(['config', 'get', 'statusLine'], get)).toBe(0);
      expect(get.stdoutText()).toBe('echo hi\n');
    } finally {
      await env.dispose();
    }
  });

  it('`env` lists the variables and which are set, and never a value', async () => {
    const env = await testEnv({ ANTHROPIC_API_KEY: 'sk-ant-hidden-value-0123456789' });
    try {
      const io = captureIo(env.env, env.dir);
      expect(await main(['env'], io)).toBe(0);
      expect(io.stdoutText()).toMatch(/ANTHROPIC_API_KEY\s+set\s/);
      expect(io.stdoutText()).not.toContain('sk-ant-hidden-value');
      expect(io.stdoutText()).toMatch(/_SERVER\s+not set/);
      const help = captureIo(env.env, env.dir);
      await main(['--help'], help);
      expect(help.stdoutText()).toContain('--add-dir');
      expect(help.stdoutText()).toContain('env');
    } finally {
      await env.dispose();
    }
  });
});

describe('the slash commands are registered and answer', () => {
  it('every new command is reachable by both aliases on the cli surface', () => {
    for (const id of [
      'directory.add',
      'directory.change',
      'style.select',
      'side.ask',
      'feedback.send',
      'release.notes',
    ]) {
      const definition = commands.get(id as `${string}.${string}`);
      expect(definition?.surfaces).toContain('cli');
      expect(commands.resolve(definition?.aliases.cuck ?? '')?.id).toBe(id);
      expect(commands.resolve(definition?.aliases.standard ?? '')?.id).toBe(id);
    }
  });

  it('/add-dir, /cd, /output-style and /feedback act on the runtime and print their answer', async () => {
    const env = await testEnv();
    try {
      const folders = new Set([env.dir, path.join(env.dir, 'docs'), path.join(env.dir, 'docs', 'sub')]);
      const fake = (): LocalHost =>
        ({
          tools: { call: () => Promise.resolve({ ok: true }) },
          observe: () => () => undefined,
          setController: () => undefined,
          setMode: () => undefined,
          mode: 'ask',
          dispose: () => Promise.resolve(),
        }) as unknown as LocalHost;
      const local = new DirectoryHost({
        primary: fake(),
        primaryRoot: env.dir,
        open: () => Promise.resolve(fake()),
        isDirectory: (c) => Promise.resolve(folders.has(c)),
      });
      const options = {
        addDirs: [],
        appendSystemPrompt: null,
        appendSystemPromptFile: null,
        outputStyle: null,
      } as unknown as RunOptions;
      const extras = await prepareExtras(
        options,
        DEFAULT_SETTINGS,
        { user: path.join(env.dir, 'u'), project: path.join(env.dir, 'p') },
        env.dir,
      );
      const runtime = {
        local,
        extras,
        model: null,
        connection: { mock: true, server: 'mock' },
        paths: { stateDir: path.join(env.dir, 'state') },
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

      await runSlash('/add-dir docs', ctx);
      expect(lines.at(-1)).toContain(`Added ${path.join(env.dir, 'docs')}`);
      await runSlash('/add-dir nope', ctx);
      expect(lines.at(-1)).toContain('is not a folder');
      await runSlash('/add-dir', ctx);
      expect(lines.at(-1)).toContain(path.join(env.dir, 'docs'));
      await runSlash('/cd docs/sub', ctx);
      expect(local.cwd).toBe(path.join(env.dir, 'docs', 'sub'));
      await runSlash('/cd /', ctx);
      expect(lines.at(-1)).toContain('is not inside a folder of this session');

      await runSlash('/output-style concise', ctx);
      expect(extras.style?.name).toBe('concise');
      await runSlash('/costume nope', ctx);
      expect(lines.at(-1)).toContain('No output style nope');
      expect(extras.style?.name).toBe('concise');
      // The next message carries the style, the added folder and the working directory.
      const sent = standingPrompt(extras, local, 'do it');
      expect(sent).toContain(BUILT_IN_STYLES.find((style) => style.name === 'concise')?.text ?? 'missing');
      expect(sent).toContain(path.join(env.dir, 'docs'));
      expect(sent.endsWith('do it')).toBe(true);
      expect(standingPrompt(extras, local, 'again')).toBe('again');

      await runSlash('/feedback the star is broken', ctx);
      expect(lines.at(-1)).toContain('Nothing was sent');
      const saved = await readdir(path.join(env.dir, 'state', 'feedback'));
      expect(saved).toHaveLength(1);
      expect(await readFile(path.join(env.dir, 'state', 'feedback', saved[0] ?? ''), 'utf8')).toContain(
        'the star is broken',
      );
    } finally {
      await env.dispose();
    }
  });
});
