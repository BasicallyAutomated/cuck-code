/**
 * A model that cannot read images gets words in their place (2026-11-26, local test 2: a pinned local Qwen without
 * its vision encoder took a screenshot (a text-only model stands in for it here), and the call was refused as "it can't do what this message needs (images)",
 * ending 27 minutes of work; the image stayed in the history to refuse the next turn too). Only a PINNED model the
 * catalogue says lacks images; a model that reads them, a routed call and an unknown model keep their images.
 */
import { describe, expect, it } from 'vitest';
import type { ModelRequest } from '@cuckcode/agent-runtime';
import { routedModelPort, withoutImagesFor } from './model-port.ts';

const PNG = new Uint8Array([137, 80, 78, 71]);

const requestFor = (modelId: string | null): ModelRequest => ({
  ledger: { projectId: 'p', sessionId: 's', userId: 'u' } as unknown as ModelRequest['ledger'],
  tier: null,
  modelId,
  system: '',
  messages: [
    {
      role: 'user',
      content: [
        { type: 'text', text: 'here is the screenshot' },
        { type: 'image', mediaType: 'image/png', data: PNG },
      ],
    },
  ] as unknown as ModelRequest['messages'],
  tools: [],
  signal: new AbortController().signal,
});

const hasImage = (request: ModelRequest): boolean =>
  request.messages.some((message) => message.content.some((part) => part.type === 'image'));

describe('images and a model that cannot read them', () => {
  it('a pinned text-only model gets a note in place of each image', () => {
    const out = withoutImagesFor(requestFor('fireworks/glm-5p3'));
    expect(hasImage(out)).toBe(false);
    expect(JSON.stringify(out.messages)).toContain('cannot read images');
    expect(JSON.stringify(out.messages)).toContain('here is the screenshot');
  });

  it('a model that reads images, a routed call and an unknown model keep them (the negative controls)', () => {
    expect(hasImage(withoutImagesFor(requestFor('anthropic/claude-sonnet-5-5')))).toBe(true);
    expect(hasImage(withoutImagesFor(requestFor(null)))).toBe(true);
    expect(hasImage(withoutImagesFor(requestFor('someone/not-in-the-catalogue')))).toBe(true);
  });

  it('the call no longer asks for a model that reads images', async () => {
    const seen: { needs: readonly string[]; images: boolean }[] = [];
    const port = routedModelPort({
      guardKey: null,
      governance: () => Promise.resolve(null),
      // eslint-disable-next-line @typescript-eslint/require-await -- a stand-in stream that answers at once
      async *stream(billed) {
        seen.push({
          needs: billed.needs ?? [],
          images: billed.messages.some((message) => message.content.some((part) => part.type === 'image')),
        });
        yield {
          type: 'done',
          stopReason: 'end_turn',
          usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
        } as never;
      },
    });
    for await (const _event of port.stream(requestFor('fireworks/glm-5p3'))) {
      // drained
    }
    expect(seen).toEqual([{ needs: [], images: false }]);
  });
});
