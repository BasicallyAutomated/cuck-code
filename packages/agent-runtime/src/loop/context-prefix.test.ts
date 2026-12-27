/**
 * The system prompt's prefix is byte-stable between turns (HW §4: llama.cpp, like a vendor's prompt cache, reuses the
 * prompt up to its first changed byte; a cold first call took 30 s, the same question again 14 s). What was recalled
 * for a turn's input is the only per-turn part, so it goes last. Negative control: placed before the sections (the
 * order before HW §4), two turns would share only the memory block.
 */
import { describe, expect, it } from 'vitest';
import { familyFor } from '../profiles/families.ts';
import { buildStartingContext, type ContextSection } from './context.ts';

const SECTIONS: readonly ContextSection[] = [
  { kind: 'instructions', label: 'AGENTS.md', text: '# Project\n\nRun the tests with pnpm test.' },
  { kind: 'brief', label: 'Environment', text: 'Commands you run here run on this host: apphost.' },
];

const build = (recalled: string | null) =>
  buildStartingContext({
    memoryBlock: '# Background notes\n- the site lives on apphost',
    recalled,
    sections: SECTIONS,
    family: familyFor('openai/qwen3.8-27b'),
    summary: null,
    tools: [],
  });

const sharedPrefix = (a: string, b: string): number => {
  let at = 0;
  while (at < a.length && a[at] === b[at]) at += 1;
  return at;
};

describe('a byte-stable system prompt prefix', () => {
  it('two turns recalling different notes share everything but the recalled part, which comes last', () => {
    const one = build('- recalled: the RSVP form posts to /api/rsvp');
    const two = build('- recalled: the gallery reads /photos');
    const fixed = build(null).system;
    expect(one.system.startsWith(fixed)).toBe(true);
    expect(two.system.startsWith(fixed)).toBe(true);
    expect(sharedPrefix(one.system, two.system)).toBeGreaterThanOrEqual(fixed.length);
    expect(one.context.items.at(-1)?.kind).toBe('recalled');
    // Negative control: the recalled part placed right after the memory block shares only that block.
    const memoryOnly = '# Background notes\n- the site lives on apphost';
    const early = (recalled: string) => [memoryOnly, recalled, ...SECTIONS.map((section) => section.text)].join('\n\n');
    const lost = sharedPrefix(
      early('- recalled: the RSVP form posts to /api/rsvp'),
      early('- recalled: the gallery reads /photos'),
    );
    expect(lost).toBeLessThan(fixed.length / 2);
  });
});
