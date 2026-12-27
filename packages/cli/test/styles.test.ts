/**
 * A4h.4: the terminal's commands follow the naming style. Every command the CLI offers runs by BOTH aliases (never
 * "unknown"), every one has its description and its title/description in both styles, and the style setting picks
 * which alias is offered while both keep working. Mutants: an alias dropped or a style value missing is caught.
 */
import { commands, NAMING_STYLES } from '@cuckcode/ui/commands';
import { afterEach, describe, expect, it } from 'vitest';
import { parseCliArgs } from '../src/args.ts';
import { startRuntime, type Runtime } from '../src/runtime.ts';
import { commands as commandCopy } from '../../../src/copy/en/commands.ts';
import { CLI_COMMANDS, describeCommand, slashNames } from '../src/tui/registry.ts';
import { runSlash, slashHelp, styleOf } from '../src/tui/commands.ts';
import { testEnv, type TestEnv } from './helpers.ts';

let env: TestEnv | null = null;
let runtime: Runtime | null = null;
afterEach(async () => {
  await runtime?.dispose();
  await env?.dispose();
  runtime = null;
  env = null;
}, 60_000);

async function start(extra: readonly string[] = []) {
  env = await testEnv();
  const parsed = parseCliArgs(['--mock', ...extra]);
  if (parsed.kind !== 'run') throw new Error('expected a run');
  runtime = await startRuntime(parsed.options, { env: env.env, cwd: env.dir, confirm: null, latencyScale: 0 });
  env.cleanup.push(runtime.root);
  return runtime;
}

const textAt = (id: string, field: 'title' | 'description'): Readonly<Record<string, unknown>> | undefined => {
  let node: unknown = commandCopy;
  for (const segment of id.split('.')) node = (node as Readonly<Record<string, unknown>> | undefined)?.[segment];
  return (node as Readonly<Record<string, Readonly<Record<string, unknown>>>> | undefined)?.[field];
};

describe('naming styles in the terminal', () => {
  it('every key is in both styles: each registry command has a title and a description for cuck AND standard', () => {
    for (const definition of commands.definitions) {
      for (const field of ['title', 'description'] as const) {
        for (const style of NAMING_STYLES) {
          const value = textAt(definition.id, field)?.[style];
          expect(typeof value === 'string' && value !== '', `${definition.id}.${field}.${style}`).toBe(true);
        }
      }
    }
  });

  it('every command the CLI offers has a terminal description, and offers one alias per style', () => {
    expect(CLI_COMMANDS.length).toBeGreaterThan(0);
    for (const definition of CLI_COMMANDS) {
      expect(describeCommand(definition.id, '/x').length, definition.id).toBeGreaterThan(0);
      for (const style of NAMING_STYLES) expect(slashNames(style)).toContain(definition.aliases[style]);
    }
    expect(slashNames('cuck')).not.toEqual(slashNames('standard'));
  });

  it('runs EVERY offered command by BOTH aliases: none answers "unknown"', async () => {
    const live = await start();
    for (const definition of CLI_COMMANDS) {
      // Stopping or leaving would end the test's session.
      if (definition.id === 'app.exit') continue;
      for (const style of NAMING_STYLES) {
        const printed: string[] = [];
        let exited = false;
        await runSlash(`/${definition.aliases[style]}`, {
          runtime: live,
          print: (text) => printed.push(text),
          clear: () => undefined,
          showTranscript: () => undefined,
          refresh: () => undefined,
          exit: () => {
            exited = true;
          },
          signal: new AbortController().signal,
        });
        expect(printed.join('\n'), `${definition.id} as /${definition.aliases[style]}`).not.toMatch(/unknown command/i);
        expect(exited).toBe(false);
      }
    }
  }, 60_000);

  it('the exit command is handled by both aliases too (they reach their own handler)', async () => {
    const live = await start();
    const exit = CLI_COMMANDS.find((definition) => definition.id === 'app.exit');
    expect(exit).toBeDefined();
    for (const style of NAMING_STYLES) {
      let exited = false;
      await runSlash(`/${exit?.aliases[style] ?? ''}`, {
        runtime: live,
        print: () => undefined,
        clear: () => undefined,
        showTranscript: () => undefined,
        refresh: () => undefined,
        exit: () => {
          exited = true;
        },
        signal: new AbortController().signal,
      });
      expect(exited, style).toBe(true);
    }
  });

  it('the style setting picks the alias the help offers, and the other still works', async () => {
    const live = await start();
    for (const style of NAMING_STYLES) {
      const other = style === 'cuck' ? 'standard' : 'cuck';
      expect(slashHelp(style)).toContain(`/${commands.aliasFor('model.select', style) ?? ''}`);
      expect(slashHelp(style)).not.toContain(`(/${commands.aliasFor('model.select', other) ?? ''})`);
    }
    expect(styleOf(live)).toBe('cuck');
  });

  it('negative control: an alias that is not in the registry is unknown, in either style', async () => {
    const live = await start();
    const printed: string[] = [];
    await runSlash('/definitely-not-a-command', {
      runtime: live,
      print: (text) => printed.push(text),
      clear: () => undefined,
      showTranscript: () => undefined,
      refresh: () => undefined,
      exit: () => undefined,
      signal: new AbortController().signal,
    });
    expect(printed.join('\n')).toMatch(/unknown command/i);
  });
});
