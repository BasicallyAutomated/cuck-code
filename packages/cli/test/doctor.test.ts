/** A4h.1: `doctor` names each failing prerequisite on its own line and exits 1; a clean machine exits 0 (control). */
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { envName } from '../src/brand.ts';
import { nodeCheck } from '../src/doctor.ts';
import { main } from '../src/main.ts';
import { captureIo, testEnv } from './helpers.ts';

async function doctor(args: readonly string[], extra: Record<string, string | undefined> = {}) {
  const env = await testEnv(extra);
  try {
    const io = captureIo(env.env, env.dir);
    const code = await main(['doctor', ...args], io);
    return { code, out: io.stdoutText(), dir: env.dir };
  } finally {
    await env.dispose();
  }
}

describe('doctor', () => {
  it('judges the Node version at the 24.15 line', () => {
    expect(nodeCheck('24.15.0').level).toBe('ok');
    expect(nodeCheck('25.0.1').level).toBe('ok');
    expect(nodeCheck('24.14.9')).toMatchObject({ level: 'fail', text: expect.stringContaining('24.14.9') as string });
    expect(nodeCheck('22.20.0').level).toBe('fail');
  });

  it('control: a clean machine passes, with a ✓ per prerequisite and a summary of 0 failures', async () => {
    const { code, out } = await doctor(['--mock']);
    expect(code).toBe(0);
    expect(out).toMatch(/✓ Node \d+/);
    expect(out).not.toContain('✕');
    expect(out).toMatch(/0 problems/);
  });

  it('names a missing project folder and exits 1', async () => {
    const { code, out } = await doctor(['--mock', '--root', '/nonexistent/folder-for-doctor']);
    expect(code).toBe(1);
    expect(out).toContain(`✕ Project folder ${path.resolve('/nonexistent/folder-for-doctor')} not found`);
  });

  const NO_KEYS = {
    ANTHROPIC_API_KEY: undefined,
    [envName('ANTHROPIC_API_KEY')]: undefined,
    FIREWORKS_API_KEY: undefined,
    OPENAI_API_KEY: undefined,
  };

  it('local mode without a model key fails naming every vendor key; with one it passes', async () => {
    const without = await doctor(['--server', 'local'], NO_KEYS);
    expect(without.code).toBe(1);
    expect(without.out).toMatch(/✕ .*model key/);
    expect(without.out).toMatch(/ANTHROPIC_API_KEY, FIREWORKS_API_KEY or OPENAI_API_KEY/);
    const withKey = await doctor(['--server', 'local'], { ...NO_KEYS, ANTHROPIC_API_KEY: 'sk-test-key-not-real' });
    expect(withKey.code).toBe(0);
    expect(withKey.out).toMatch(/✓ Local mode.*: Anthropic$/m);
    expect(withKey.out).not.toContain('sk-test-key-not-real');
  });

  it('a Fireworks or OpenAI-compatible key alone passes, and doctor names the vendors it found', async () => {
    const fireworks = await doctor(['--server', 'local'], { ...NO_KEYS, FIREWORKS_API_KEY: 'fw-test-key-not-real' });
    expect(fireworks.code).toBe(0);
    expect(fireworks.out).toMatch(/✓ Local mode.*: Fireworks$/m);
    expect(fireworks.out).not.toContain('needs ANTHROPIC_API_KEY');
    expect(fireworks.out).not.toContain('fw-test-key-not-real');
    const both = await doctor(['--server', 'local'], {
      ...NO_KEYS,
      [envName('ANTHROPIC_API_KEY')]: 'sk-test-key-not-real',
      FIREWORKS_API_KEY: 'fw-test-key-not-real',
      OPENAI_API_KEY: 'sk-openai-not-real',
    });
    expect(both.code).toBe(0);
    expect(both.out).toMatch(/✓ Local mode.*: Anthropic, Fireworks, OpenAI-compatible$/m);
  });

  it('an unreachable server fails and names it; with nothing set it checks local mode (L.15: the default)', async () => {
    const down = await doctor(['--server', 'http://127.0.0.1:1']);
    expect(down.code).toBe(1);
    expect(down.out).toMatch(/✕ .*(127\.0\.0\.1|unreachable|reach)/i);
    expect(down.out).toContain('Server http://127.0.0.1:1');
    const unset = await doctor([], { ANTHROPIC_API_KEY: 'sk-test-key-not-real' });
    expect(unset.code).toBe(0);
    expect(unset.out).toMatch(/✓ Local mode/);
    expect(unset.out).not.toMatch(/No (server|engine) set/);
  });
});
