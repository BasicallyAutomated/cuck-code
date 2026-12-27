/**
 * The picker lists what the person's own AI accounts can pay for (overnight 2026-11-19, gaps item 6): a local install
 * whose key was added in Settings › My AI accounts offered only "Echo (test)".
 */
import { describe, expect, it } from 'vitest';
import type { CatalogueModel, ModelInfo } from '../../../src/api/contract/index.ts';
import { mergePicker } from './picker.ts';

const echo: ModelInfo = { id: 'fake/echo', name: 'Echo (test)', description: '', tags: [], available: true };
const gatewayEcho = { models: [echo], defaultModelId: 'fake/echo' };

const model = (id: string, tier: CatalogueModel['tier'], extra: Partial<CatalogueModel> = {}): CatalogueModel =>
  ({
    id,
    vendor: 'anthropic',
    displayName: id,
    tier,
    tierSource: 'shipped',
    capabilities: ['tools'],
    contextTokens: 200_000,
    maxOutputTokens: 8_000,
    price: null,
    available: true,
    ...extra,
  }) as CatalogueModel;

const pooled = [
  model('anthropic/claude-haiku-5-5', 'fast'),
  model('anthropic/claude-sonnet-5-5', 'standard'),
  model('anthropic/claude-opus-5-5', 'frontier', { available: false }),
  model('openai/text-embedding-3-small', 'fast', { capabilities: ['embeddings'] }),
];

describe('the chat picker', () => {
  it('adds the pool’s chat models, drops the unpinned test model and defaults to a standard one', () => {
    const list = mergePicker(gatewayEcho, pooled, []);
    expect(list.models.map((entry) => entry.id)).toEqual(['anthropic/claude-haiku-5-5', 'anthropic/claude-sonnet-5-5']);
    expect(list.defaultModelId).toBe('anthropic/claude-sonnet-5-5');
  });

  it('negative controls: no pool leaves the gateway as it was; a pinned test model stays', () => {
    expect(mergePicker(gatewayEcho, [], [])).toEqual(gatewayEcho);
    expect(mergePicker(gatewayEcho, pooled, ['fake/echo']).models.map((entry) => entry.id)).toContain('fake/echo');
  });

  it('keeps the gateway’s own default when it can answer, and never lists a model twice', () => {
    const sonnet: ModelInfo = { ...echo, id: 'anthropic/claude-sonnet-5-5', name: 'Claude Sonnet 5.5' };
    const list = mergePicker({ models: [sonnet], defaultModelId: sonnet.id }, pooled, []);
    expect(list.defaultModelId).toBe(sonnet.id);
    expect(list.models.filter((entry) => entry.id === sonnet.id)).toHaveLength(1);
  });
});
