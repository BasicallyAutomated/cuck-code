/**
 * Memory citation markers (`[m:ID]`, the memory engine's usage feedback) never reach the person: the worker's
 * render drops them from text (an unfinished one at the end of streaming text too) but keeps them in code, and a
 * conversation's preview drops them. Before (overnight 2026-11-19) a reply read "periwinkle-42 [m:b0d32511-…]".
 */
import type { Root } from 'hast';
import { describe, expect, it } from 'vitest';
import { withoutCitationMarkers } from '@cuckcode/memory';
import { createPipeline } from '../../../src/workers/markdown/pipeline.ts';

const pipeline = createPipeline({ footnoteLabel: 'Footnotes', footnoteBackLabel: 'Back to reference {n}' });
const ID = 'b0d32511-4459-4bb3-a727-09cf9928fb41';

function text(root: Root): string {
  let out = '';
  const walk = (node: { type: string; value?: string; children?: unknown[] }): void => {
    if (node.type === 'text') out += node.value ?? '';
    for (const child of node.children ?? []) walk(child as typeof node);
  };
  walk(root);
  return out;
}

const rendered = (source: string): string => text(pipeline.render(pipeline.parse(source), 'm1').hast);

describe('memory markers', () => {
  it('are dropped from a rendered reply', () => {
    expect(rendered(`Canary: periwinkle-42 [m:${ID}].`)).toBe('Canary: periwinkle-42.');
    expect(rendered(`Two [m:${ID}][m:${ID}] notes`)).toBe('Two notes');
  });

  it('an unfinished marker at the end of streaming text is not shown', () => {
    expect(rendered('Canary: periwinkle-42 [m:b0d3')).toBe('Canary: periwinkle-42');
  });

  it('stay in code, and other brackets are left alone', () => {
    expect(rendered(`\`[m:${ID}]\``)).toContain(`[m:${ID}]`);
    expect(rendered('See [1] and [mine]')).toContain('[mine]');
  });

  it('are dropped from a conversation preview', () => {
    expect(withoutCitationMarkers(`periwinkle-42 [m:${ID}]`)).toBe('periwinkle-42');
    expect(withoutCitationMarkers('nothing here')).toBe('nothing here');
  });
});
