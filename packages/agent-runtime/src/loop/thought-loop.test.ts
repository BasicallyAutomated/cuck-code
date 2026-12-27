/**
 * The thought-loop detector (./thought-loop.ts). The real cases (2026-12-20): a qwen4 call that reasoned 381,391 characters in 770 s cycling the same lines, and one that wrote
 * "Writing test assertions..." nine times. Negative controls: a block repeated five times (one short), numbered lines,
 * and ordinary varied reasoning are never loops; the one false alarm over 9,793 real steps (keyframe lines that differ
 * only in their numbers) is pinned here.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  blockExcerpt,
  CHECK_EVERY_CHARS,
  DEFAULT_THOUGHT_LOOP,
  diceSimilarity,
  thoughtLoopAt,
  thoughtLoopWatch,
} from './thought-loop.ts';

const CYCLE =
  "I'll write the response.\n\nOK.\n\nHere.\n\nLet me write it.\n\nI'm calling the tools.\n\nOutput.\n\nHere.\n\nOK.\n\n" +
  'Let me write the tool calls.\n\nWriting.\n\n';

describe('thoughtLoopAt', () => {
  it('finds a cycle six times in a row, keeping what came before and one copy', () => {
    const before = 'The brake path still runs through the locked-wheel impulse. Let me fix vehicle.ts first.\n';
    const text = before + CYCLE.repeat(6);
    const loop = thoughtLoopAt(text);
    expect(loop?.times).toBe(6);
    expect(loop?.block.startsWith("I'll write the response.")).toBe(true);
    expect(text.slice(0, loop?.keepTo)).toBe(before + CYCLE.trimEnd());
  });

  it('one line nine times ("Writing test assertions...")', () => {
    expect(thoughtLoopAt('Now the tests.\n' + 'Writing test assertions...\n'.repeat(9))?.times).toBe(9);
  });

  it('nearly letter for letter counts: case, spacing and a typo do not hide it', () => {
    const variants = [
      'Let me check the brake impulse in vehicle.ts again before I change it.',
      'let me check the brake  impulse in vehicle.ts again before I change it.',
      'Let me check the brake impulse in vehicle.ts again, before I change it.',
      'Let me chek the brake impulse in vehicle.ts again before I change it.',
      'Let me check the brake impulse in vehicle.ts again before I change it.',
      'LET ME CHECK the brake impulse in vehicle.ts again before I change it.',
    ];
    expect(thoughtLoopAt(variants.join('\n') + '\n')?.times).toBe(6);
  });

  it('negative control: five copies is not yet a loop; the sixth makes it one', () => {
    expect(thoughtLoopAt(CYCLE.repeat(5))).toBeNull();
    expect(thoughtLoopAt(CYCLE.repeat(6))).not.toBeNull();
  });

  it('negative control: lines that differ only in their numbers are an enumeration, not a loop', () => {
    const keyframes = [0, 10, 20, 30, 40, 50, 60, 70]
      .map((at) => `${String(at)}% { filter: drop-shadow(0 0 4px var(--hg-glow)); }`)
      .join('\n');
    expect(thoughtLoopAt(keyframes + '\n')).toBeNull();
    const steps = Array.from({ length: 8 }, (_, i) => `Step ${String(i + 1)}: read the next collider chunk.`);
    expect(thoughtLoopAt(steps.join('\n') + '\n')).toBeNull();
  });

  it('negative control: a short interjection repeated is not a thought ("Hmm." under minBlockChars)', () => {
    expect(thoughtLoopAt('Hmm.\n'.repeat(12))).toBeNull();
  });

  it('negative control: an unfinished last sentence is not counted until it ends', () => {
    const unit = 'Let me look at the heightfield cell again to see what lifts it.\n';
    expect(thoughtLoopAt(unit.repeat(5) + unit.slice(0, 30))).toBeNull();
  });

  it('a dot inside a word does not end a sentence', () => {
    const line = 'Reading terrain-height.ts and physics.ts again, the grid is 1.5 m.\n';
    const loop = thoughtLoopAt(line.repeat(6));
    expect(loop?.block).toBe(line.trim());
  });

  it('property: any block of at least minBlockChars, repeated `times` times after anything, is found; one fewer is not', () => {
    const sentence = fc
      .array(fc.constantFrom('brake', 'wheel', 'impulse', 'grid', 'cell', 'lift', 'check', 'again', 'the', 'now'), {
        minLength: 5,
        maxLength: 12,
      })
      .map((words) => `${words.join(' ')}.`);
    fc.assert(
      fc.property(
        fc.array(sentence, { minLength: 1, maxLength: 3 }),
        fc.string({ maxLength: 200 }).map((s) => s.replace(/[.!?\n]/g, ' ')),
        (sentences, prefix) => {
          const block = sentences.join(' ') + '\n';
          const before = prefix.trim() === '' ? '' : `${prefix}.\n`;
          const found = thoughtLoopAt(before + block.repeat(DEFAULT_THOUGHT_LOOP.times));
          expect(found).not.toBeNull();
          expect(found?.times).toBeGreaterThanOrEqual(DEFAULT_THOUGHT_LOOP.times);
          const fewer = thoughtLoopAt(before + block.repeat(DEFAULT_THOUGHT_LOOP.times - 1));
          // One fewer copy is a loop only if the block is itself made of a smaller repeating block.
          if (fewer !== null) expect(fewer.block.length).toBeLessThan(block.trim().length);
        },
      ),
      { numRuns: 200 },
    );
  });
});

describe('thoughtLoopWatch', () => {
  it('looks again only every CHECK_EVERY_CHARS, and answers once the loop is there', () => {
    const watch = thoughtLoopWatch();
    const text = CYCLE.repeat(8);
    let found = null;
    let at = 16;
    for (; at <= text.length && found === null; at += 16) found = watch.look(text.slice(0, at));
    expect(found).not.toBeNull();
    expect(at - 16).toBeLessThanOrEqual(CYCLE.length * 6 + CHECK_EVERY_CHARS + 16);
  });
});

describe('helpers', () => {
  it('diceSimilarity: 1 for equal, near 1 for one changed letter, low for different text', () => {
    expect(diceSimilarity('abc def', 'abc def')).toBe(1);
    expect(diceSimilarity('let me check the brake', 'let me chek the brake')).toBeGreaterThan(0.9);
    expect(diceSimilarity('let me check the brake', 'write the tests now')).toBeLessThan(0.5);
  });

  it('blockExcerpt keeps one line under the limit', () => {
    expect(blockExcerpt('a\n\nb')).toBe('a b');
    expect(blockExcerpt('x'.repeat(300)).length).toBe(160);
  });
});
