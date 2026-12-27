/**
 * The engine the CLI boots gets the person's vendor keys under the names the engine reads (./open.ts `engineEnvOf`):
 * `<PREFIX>_ANTHROPIC_API_KEY`, which local mode has always accepted, becomes the engine's `ANTHROPIC_API_KEY`, and so
 * its environment Anthropic account. The caller's environment is never written.
 */
import { describe, expect, it } from 'vitest';
import { envName } from '../brand.ts';
import { engineEnvOf } from './open.ts';

const PREFIXED = envName('ANTHROPIC_API_KEY');

describe('engineEnvOf', () => {
  it('hands the prefixed Anthropic key to the engine as ANTHROPIC_API_KEY', () => {
    const env = { [PREFIXED]: ' sk-ant-prefixed ', FIREWORKS_API_KEY: 'fw-key' };
    const out = engineEnvOf(env);
    expect(out['ANTHROPIC_API_KEY']).toBe('sk-ant-prefixed');
    expect(out['FIREWORKS_API_KEY']).toBe('fw-key');
    expect(env).not.toHaveProperty('ANTHROPIC_API_KEY');
  });

  it('the prefixed key wins over the plain one, as in local mode (localKeyOf)', () => {
    expect(engineEnvOf({ [PREFIXED]: 'sk-ant-prefixed', ANTHROPIC_API_KEY: 'sk-ant-plain' })['ANTHROPIC_API_KEY']).toBe(
      'sk-ant-prefixed',
    );
  });

  it('keeps the plain key, and adds nothing when neither is set (negative control)', () => {
    expect(engineEnvOf({ ANTHROPIC_API_KEY: 'sk-ant-plain' })['ANTHROPIC_API_KEY']).toBe('sk-ant-plain');
    expect(engineEnvOf({ [PREFIXED]: '  ' })).not.toHaveProperty('ANTHROPIC_API_KEY');
    expect(engineEnvOf({})).not.toHaveProperty('ANTHROPIC_API_KEY');
  });
});
