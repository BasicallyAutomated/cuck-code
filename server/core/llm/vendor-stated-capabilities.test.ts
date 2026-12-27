/**
 * What a vendor's model list states outright about reading images (and, for Anthropic, PDFs) wins over the shipped
 * entry's guess (2026-12-03: GLM 5.3 Flash was shipped as text-only, copied from GLM 5.3, while Fireworks lists
 * `supports_image_input: true` and a red PNG came back "Red"; every image sent to it was swapped for a "cannot read
 * images" note). The shipped entry still names it, tiers it and prices it.
 */
import { describe, expect, it } from 'vitest';
import type { ModelRequest } from '@cuckcode/agent-runtime';
import type { CatalogueEntry } from '@cuckcode/model-routing';
import { withoutImagesFor } from '../../features/engine/model-port.ts';
import { entriesFor, type ListedModel } from './live-catalogue.ts';

const source = { vendor: 'fireworks', prefix: 'fireworks' } as const;

const preset = (capabilities: CatalogueEntry['capabilities']): CatalogueEntry => ({
  id: 'fireworks/shipped-model',
  vendor: 'fireworks',
  vendorModel: 'accounts/fireworks/models/shipped-model',
  displayName: 'Shipped Model (Fireworks)',
  tier: 'fast',
  tierSource: 'manual',
  capabilities,
  contextTokens: 131_072,
  maxOutputTokens: 16_384,
  price: null,
});

const listed = (stated: ListedModel['stated']): ListedModel => ({
  vendorModel: 'accounts/fireworks/models/shipped-model',
  kind: 'chat',
  capabilities: ['tools'],
  ...(stated === undefined ? {} : { stated }),
});

describe("a vendor's stated image support", () => {
  it('adds images the shipped entry lacks when the vendor says it reads them', () => {
    const { entries } = entriesFor(source, [listed({ images: true })], [preset(['tools', 'reasoning'])]);
    expect(entries[0]?.capabilities).toEqual(['tools', 'reasoning', 'images']);
    // Name, tier and price stay the shipped entry's.
    expect(entries[0]).toMatchObject({ displayName: 'Shipped Model (Fireworks)', tier: 'fast' });
    expect(entries[0]?.price).toBeNull();
  });

  it('removes images the shipped entry claims when the vendor says it does not read them', () => {
    const { entries } = entriesFor(source, [listed({ images: false })], [preset(['tools', 'images'])]);
    expect(entries[0]?.capabilities).toEqual(['tools']);
  });

  it('keeps the shipped answer when the vendor says nothing', () => {
    const { entries } = entriesFor(source, [listed(undefined)], [preset(['tools', 'images'])]);
    expect(entries[0]?.capabilities).toEqual(['tools', 'images']);
  });

  it('applies a stated documents answer (Anthropic pdf_input) too', () => {
    const anthropic = { vendor: 'anthropic', prefix: 'anthropic' } as const;
    const shipped: CatalogueEntry = { ...preset(['tools']), vendor: 'anthropic', id: 'anthropic/x', vendorModel: 'x' };
    const { entries } = entriesFor(
      anthropic,
      [{ vendorModel: 'x', kind: 'chat', capabilities: ['tools'], stated: { images: true, documents: true } }],
      [shipped],
    );
    expect(entries[0]?.capabilities).toEqual(['tools', 'images', 'documents']);
  });
});

describe('a pinned GLM 5.3 Flash request', () => {
  it('keeps its image (the shipped entry now says it reads images)', () => {
    const request = {
      ledger: { projectId: 'p', sessionId: 's', userId: 'u' },
      tier: null,
      modelId: 'fireworks/glm-5p3-flash',
      system: '',
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: 'what colour is this?' },
            { type: 'image', mediaType: 'image/png', data: new Uint8Array([137, 80, 78, 71]) },
          ],
        },
      ],
      tools: [],
      signal: new AbortController().signal,
    } as unknown as ModelRequest;
    const out = withoutImagesFor(request);
    expect(out.messages[0]?.content.some((part) => part.type === 'image')).toBe(true);
  });
});
