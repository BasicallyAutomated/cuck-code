/** What a failed Claude Code turn says to the person (./on-claude-code.ts `plainEngineError`). */
import { describe, expect, it } from 'vitest';
import { plainEngineError, ranOutText, waterfallNotice } from './on-claude-code.ts';

describe('a failed Claude Code turn, said plainly', () => {
  it('names a signed-out account and what to do, and that nothing ran on the API', () => {
    const said = plainEngineError('Precision Max', 'Invalid API key · Please run /login');
    expect(said).toContain('Precision Max is signed out of Claude Code');
    expect(said).toContain('Settings › Claude Code accounts');
    expect(said).toContain('Nothing ran on the API instead');
  });

  it('names a usage limit', () => {
    expect(plainEngineError('Max', 'Claude AI usage limit reached|1764000000')).toContain(
      'reached its Claude usage limit',
    );
  });

  it('passes any other error on as Claude Code’s own words (not as signed out)', () => {
    const said = plainEngineError('Max', 'the engine stopped reporting');
    expect(said).not.toContain('signed out');
    expect(said).toContain('the engine stopped reporting');
  });
});

describe('a reset said as how long away, not a UTC instant (2026-12-13)', () => {
  it('ranOutText says minutes, and never a UTC-looking timestamp', () => {
    const until = new Date(Date.now() + 40 * 60_000);
    const said = ranOutText('Max', 'stop', until);
    expect(said).toMatch(/it resets in (39|40|41) minutes/);
    expect(said).not.toMatch(/\d{4}-\d{2}-\d{2}T/);
  });

  it('ranOutText says hours when the reset is hours away', () => {
    const until = new Date(Date.now() + 2 * 60 * 60_000);
    expect(ranOutText('Max', 'stop', until)).toMatch(/it resets in about (2|1|3) hours/);
  });

  it('waterfallNotice carries no ISO-looking substring', () => {
    const until = new Date(Date.now() + 40 * 60_000);
    const said = waterfallNotice('Max', until);
    expect(said).toMatch(/until it resets in (39|40|41) minutes/);
    expect(said).not.toMatch(/\d{4}-\d{2}-\d{2}T/);
  });
});
