/** The command line: modes, subcommands, flags and their errors (exit 2, before anything runs). */
import { describe, expect, it } from 'vitest';
import { parseCliArgs, splitToolList } from '../src/args.ts';
import { CliError } from '../src/exit.ts';

const run = (argv: readonly string[]) => {
  const parsed = parseCliArgs(argv);
  if (parsed.kind !== 'run') throw new Error(`expected run, got ${parsed.kind}`);
  return parsed.options;
};

const usageError = (argv: readonly string[]): string => {
  try {
    parseCliArgs(argv);
  } catch (error) {
    expect(error).toBeInstanceOf(CliError);
    expect((error as CliError).code).toBe(2);
    return (error as CliError).message;
  }
  throw new Error('expected a usage error');
};

describe('parseCliArgs', () => {
  it('starts interactive by default, with an optional first prompt', () => {
    expect(run([])).toMatchObject({ headless: false, prompt: null, outputFormat: 'text', permissionMode: null });
    expect(run(['fix', 'the', 'bug'])).toMatchObject({ headless: false, prompt: 'fix the bug' });
  });

  it('parses a headless run', () => {
    expect(
      run([
        '-p',
        'fix it',
        '--output-format',
        'stream-json',
        '--permission-mode',
        'acceptEdits',
        '--allowedTools',
        'fs.edit,cmd.run(pnpm test:*)',
        '--allowedTools',
        'git',
        '--max-turns',
        '7',
        '-r',
        'abc',
        '--model',
        'm1',
        '--root',
        'x',
        '--mock',
        '--mock-workspace',
        'copy',
      ]),
    ).toMatchObject({
      headless: true,
      prompt: 'fix it',
      outputFormat: 'stream-json',
      permissionMode: 'acceptEdits',
      allowedTools: ['fs.edit', 'cmd.run(pnpm test:*)', 'git'],
      maxTurns: 7,
      resume: 'abc',
      model: 'm1',
      root: 'x',
      mock: true,
      mockWorkspace: 'copy',
    });
  });

  it('parses the subcommands', () => {
    expect(parseCliArgs(['doctor'])).toMatchObject({ kind: 'doctor' });
    expect(parseCliArgs(['config'])).toMatchObject({ kind: 'config', action: 'list' });
    expect(parseCliArgs(['config', 'set', 'server', 'https://api.example.com', '--global'])).toMatchObject({
      kind: 'config',
      action: 'set',
      key: 'server',
      value: 'https://api.example.com',
      scope: 'global',
    });
    expect(parseCliArgs(['--help'])).toEqual({ kind: 'help' });
    expect(parseCliArgs(['-v'])).toEqual({ kind: 'version' });
  });

  it('refuses what cannot work, naming the flag', () => {
    expect(usageError(['--nope'])).toContain('unknown option "--nope"');
    expect(usageError(['-p', 'x', '--output-format', 'yaml'])).toContain(
      '--output-format must be one of text, json, stream-json',
    );
    expect(usageError(['-p', 'x', '--permission-mode', 'bypass'])).toContain('--allow-bypass');
    expect(usageError(['-p', 'x', '--max-turns', 'ten'])).toContain('--max-turns');
    expect(usageError(['-p', 'x', '-c', '-r', 'id'])).toContain('--continue or --resume');
    expect(usageError(['--output-format', 'json'])).toContain('only applies with -p');
    expect(usageError(['-p', ''])).toContain('-p needs a prompt');
    expect(usageError(['config', 'set', 'server'])).toContain('needs a value');
    expect(usageError(['doctor', 'now'])).toContain('unknown command');
    // L.11: there is no sign-in; the old commands are unknown commands, never a prompt.
    expect(usageError(['login'])).toContain('unknown command "login"');
    expect(usageError(['logout', '--mock'])).toContain('unknown command "logout"');
  });

  it('keeps commas inside a command pattern', () => {
    expect(splitToolList(['cmd.run(echo a,b), fs.read', ' git '])).toEqual(['cmd.run(echo a,b)', 'fs.read', 'git']);
  });
});
