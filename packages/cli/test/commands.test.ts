/** The subcommands: config, doctor, help and version; `login` and `logout` are gone (L.11). */
import { describe, expect, it } from 'vitest';
import { COMMAND } from '../src/brand.ts';
import { main } from '../src/main.ts';
import { captureIo, testEnv } from './helpers.ts';

describe('login is gone (L.11)', () => {
  it('`login` and `logout` are unknown commands: usage on stderr, exit 2, nothing run', async () => {
    const env = await testEnv();
    try {
      for (const name of ['login', 'logout']) {
        const io = captureIo(env.env, env.dir);
        expect(await main([name], io)).toBe(2);
        expect(io.stderrText()).toContain(`unknown command "${name}"`);
        expect(io.stdoutText()).toBe('');
      }
      // NEGATIVE CONTROL: a command that exists still runs.
      const ok = captureIo(env.env, env.dir);
      expect(await main(['config', 'list'], ok)).toBe(0);
    } finally {
      await env.dispose();
    }
  });

  it('help offers no login or logout row', async () => {
    const env = await testEnv();
    try {
      const help = captureIo(env.env, env.dir);
      expect(await main(['--help'], help)).toBe(0);
      expect(help.stdoutText()).not.toMatch(new RegExp(`${COMMAND} log(in|out)\\b`));
      expect(help.stdoutText()).toContain(`${COMMAND} doctor`);
    } finally {
      await env.dispose();
    }
  });
});

describe('config', () => {
  it('sets, gets, lists and unsets, refusing unknown keys and bad values', async () => {
    const env = await testEnv();
    try {
      const io = captureIo(env.env, env.dir);
      expect(await main(['config', 'set', 'server', 'https://api.example.com/'], io)).toBe(0);
      expect(await main(['config', 'set', 'allowCommands', 'pnpm test:*, pnpm lint'], io)).toBe(0);
      const get = captureIo(env.env, env.dir);
      expect(await main(['config', 'get', 'server'], get)).toBe(0);
      expect(get.stdoutText()).toBe('https://api.example.com\n');
      const list = captureIo(env.env, env.dir);
      expect(await main(['config', 'list'], list)).toBe(0);
      expect(list.stdoutText()).toContain('allowCommands = pnpm test:*,pnpm lint  (local)');
      expect(list.stdoutText()).toContain('server = https://api.example.com  (global)');
      const bad = captureIo(env.env, env.dir);
      expect(await main(['config', 'set', 'server', 'ftp://x'], bad)).toBe(2);
      expect(bad.stderrText()).toContain('server: must be an http(s) URL');
      expect(await main(['config', 'set', 'permissionMode', 'bypass'], bad)).toBe(2);
      expect(await main(['config', 'set', 'nope', 'x'], bad)).toBe(2);
      expect(await main(['config', 'unset', 'server'], io)).toBe(0);
      const after = captureIo(env.env, env.dir);
      await main(['config', 'get', 'server'], after);
      // Unset falls back to the release default (L.15): the local engine.
      expect(after.stdoutText()).toBe('local\n');
    } finally {
      await env.dispose();
    }
  });
});

describe('doctor, help, version', () => {
  it('doctor checks the environment and exits 0 without failures', async () => {
    const env = await testEnv();
    try {
      const io = captureIo(env.env, env.dir);
      expect(await main(['doctor', '--mock'], io)).toBe(0);
      expect(io.stdoutText()).toMatch(/✓ Node \d+/);
      expect(io.stdoutText()).toContain('Colours: none');
    } finally {
      await env.dispose();
    }
  });

  it('help names the brand’s command; version prints the package version', async () => {
    const env = await testEnv();
    try {
      const help = captureIo(env.env, env.dir);
      expect(await main(['--help'], help)).toBe(0);
      expect(help.stdoutText()).toContain(`Usage: ${COMMAND} [options] [prompt]`);
      const version = captureIo(env.env, env.dir);
      expect(await main(['--version'], version)).toBe(0);
      expect(version.stdoutText()).toMatch(/^\d+\.\d+\.\d+\n$/);
    } finally {
      await env.dispose();
    }
  });
});
