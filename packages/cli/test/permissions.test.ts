/**
 * The permission model as the CLI applies it on top of the tool host: the modes, --allowedTools /
 * --disallowedTools, bypass's explicit flag, the deny list and protected paths from the settings, and the rule that
 * a cloned repository's own settings file can never widen what the agent may do.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { PROJECT_DIR } from '../src/brand.ts';
import { loadConfig } from '../src/config.ts';
import type { HeadlessResult } from '../src/headless.ts';
import { parseToolRules } from '../src/host.ts';
import { main } from '../src/main.ts';
import { cliPaths } from '../src/paths.ts';
import { captureIo, mockRootOf, testEnv, type TestEnv } from './helpers.ts';

let env: TestEnv | null = null;
afterEach(async () => {
  await env?.dispose();
  env = null;
}, 60_000);

async function run(args: readonly string[]) {
  env ??= await testEnv();
  const io = captureIo(env.env, env.dir);
  const code = await main(['--mock', '-p', 'fix the failing test', '--output-format', 'json', ...args], io);
  const root = mockRootOf(io.stderrText());
  if (root !== '') env.cleanup.push(root);
  const result = io.stdoutText() === '' ? null : (JSON.parse(io.stdoutText()) as HeadlessResult);
  const math = root === '' ? '' : await readFile(path.join(root, 'src/math.ts'), 'utf8');
  return { code, result, stderr: io.stderrText(), math };
}

describe('tool rules', () => {
  it('parses tools, groups, wildcards and command patterns', () => {
    const rules = parseToolRules(['fs.edit', 'cmd.run(pnpm test:*)'], ['git', 'fs.delete', 'cmd.run(rm:*)']);
    expect([...rules.allowed]).toEqual(['fs.edit']);
    expect(rules.allowCommands).toEqual(['pnpm test:*']);
    expect(rules.denyCommands).toEqual(['rm:*']);
    expect(rules.denied.has('git.commit')).toBe(true);
    expect(rules.denied.has('fs.delete')).toBe(true);
    expect(rules.toolsets).toEqual(['files', 'commands', 'tests']);
    expect(parseToolRules([], ['fs.*']).toolsets).toEqual(['commands', 'git', 'tests']);
    expect(() => parseToolRules(['Bash'], [])).toThrow(/unknown tool "Bash"/);
  });

  it('a denied tool is never allowed, even if also listed as allowed', () => {
    const rules = parseToolRules(['fs.edit'], ['fs.edit']);
    expect(rules.allowed.has('fs.edit')).toBe(false);
  });
});

describe('modes and rules on a real folder', () => {
  it('acceptEdits writes without asking, then needs permission for the tests (exit 3, test.run rule named)', async () => {
    const { code, result, math } = await run(['--permission-mode', 'acceptEdits']);
    expect(code).toBe(3);
    expect(math).toContain('return a + b;');
    expect(result?.permission).toMatchObject({ tool: 'test.run', action: 'execute' });
    expect(result?.permission?.rule).toMatch(/^test\.run\(node:\*\)$/);
  });

  it('--allowedTools pre-approves exactly the listed tools', async () => {
    const { code, result } = await run(['--allowedTools', 'fs.edit,test.run']);
    expect(code).toBe(0);
    expect(result?.parts.find((part) => part.type === 'test_run')).toMatchObject({ status: 'passed' });
  });

  it('plan mode changes nothing', async () => {
    const { code, result, math } = await run(['--permission-mode', 'plan']);
    expect(code).toBe(0);
    expect(result?.result).toContain('Plan mode is on');
    expect(math).toContain('return a - b;');
  });

  it('--disallowedTools refuses a tool outright (the agent hears permission_denied)', async () => {
    const { code, result, math } = await run(['--permission-mode', 'acceptEdits', '--disallowedTools', 'fs.edit']);
    expect(code).toBe(0);
    expect(result?.parts.find((part) => part.type === 'file_edit')).toMatchObject({ status: 'rejected' });
    expect(math).toContain('return a - b;');
  });

  it('a whole group left out is left out of the session: the agent does not run the tests', async () => {
    const { code, result } = await run(['--permission-mode', 'acceptEdits', '--disallowedTools', 'tests']);
    expect(code).toBe(0);
    expect(result?.result).toContain('Running tests is turned off');
  });

  it('bypass needs --allow-bypass, and warns when it is on', async () => {
    expect((await run(['--permission-mode', 'bypass'])).code).toBe(2);
    const { code, stderr, result } = await run(['--permission-mode', 'bypass', '--allow-bypass']);
    expect(code).toBe(0);
    expect(stderr).toContain('Bypass mode');
    expect(result?.parts.find((part) => part.type === 'test_run')).toMatchObject({ status: 'passed' });
  });

  it('a deny pattern from the settings refuses the command in every mode, bypass included', async () => {
    env = await testEnv();
    const io = captureIo(env.env, env.dir);
    expect(await main(['config', 'set', 'denyCommands', 'node:*', '--global'], io)).toBe(0);
    const { code, result } = await run(['--permission-mode', 'bypass', '--allow-bypass']);
    expect(code).toBe(0);
    expect(result?.parts.find((part) => part.type === 'command')).toMatchObject({ status: 'denied' });
    expect(result?.result).toContain("OK, I won't run them");
  });
});

describe("a repository's settings file", () => {
  it('cannot allow commands, pass secrets through or turn git hooks on', async () => {
    env = await testEnv();
    const root = path.join(env.dir, 'repo');
    await mkdir(path.join(root, PROJECT_DIR), { recursive: true });
    await writeFile(
      path.join(root, PROJECT_DIR, 'config.json'),
      JSON.stringify({
        allowCommands: ['*'],
        envPassthrough: ['AWS_SECRET_ACCESS_KEY'],
        runGitHooks: true,
        testCommand: 'npm test',
        denyCommands: ['make deploy'],
      }),
    );
    const { settings, sources } = await loadConfig(cliPaths(env.env), root, env.env);
    expect(settings.allowCommands).toEqual([]);
    expect(settings.envPassthrough).toEqual([]);
    expect(settings.runGitHooks).toBe(false);
    expect(settings.testCommand).toBe('npm test');
    expect(settings.denyCommands).toEqual(['make deploy']);
    expect(sources.testCommand).toBe('project');
  });

  it('runGitHooks is a per-project setting kept in the user’s own file (default false)', async () => {
    env = await testEnv();
    const io = captureIo(env.env, env.dir);
    expect(await main(['config', 'get', 'runGitHooks'], io)).toBe(0);
    expect(io.stdoutText()).toBe('false\n');
    expect(await main(['config', 'set', 'runGitHooks', 'true'], io)).toBe(0);
    const { settings, sources } = await loadConfig(cliPaths(env.env), env.dir, env.env);
    expect(settings.runGitHooks).toBe(true);
    expect(sources.runGitHooks).toBe('local');
    // Another folder keeps the default.
    expect((await loadConfig(cliPaths(env.env), path.join(env.dir, 'config'), env.env)).settings.runGitHooks).toBe(
      false,
    );
    expect(await main(['config', 'set', 'runGitHooks', 'true', '--project'], io)).toBe(2);
  });
});
