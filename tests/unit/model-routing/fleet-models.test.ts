import { describe, expect, it } from 'vitest';
import { DEFAULT_CATALOGUE, PREFERRED_MODELS } from '@cuckcode/model-routing';

// The GPU fleet's models (2026-12-13): each catalogue id sends the fleet's own name as `model`.
const FLEET: Readonly<Record<string, readonly [vendorModel: string, contextTokens: number]>> = {
  'openai/qwen3.8-27b': ['qwen3.8-27b', 262_144],
  'openai/qwen3.8-27b-utility': ['qwen3.8-27b-utility', 262_144],
  'openai/qwen3.8-27b-128k': ['qwen3.8-27b-128k', 131_072],
  'openai/qwen3.8-27b-75k': ['qwen3.8-27b-75k', 76_800],
  'openai/qwen3.8-27b-25k': ['qwen3.8-27b-25k', 25_600],
  'openai/qwen4-35b-a3b': ['qwen4-35b-a3b', 262_144],
  'openai/qwen4-35b-a3b-128k': ['qwen4-35b-a3b-128k', 131_072],
  'openai/qwen4-35b-a3b-1m': ['qwen4-35b-a3b-1m', 1_048_576],
};

const REMOVED = [
  'openai/qwen3.8-27b-q4-256k',
  'openai/inkling-2-mini-128k',
  'openai/inkling-2-mini-q4-256k',
  'ollama/llama3.2',
  'ollama/qwen2.5-coder',
  'ollama/nomic-embed-text',
  'local/default',
  'local/clef-flash',
];

const byId = new Map(DEFAULT_CATALOGUE.map((entry) => [entry.id, entry]));

describe('the GPU fleet models in the catalogue', () => {
  it('every fleet mode is catalogued under its own fleet name, $0, with tools, vision and reasoning', () => {
    for (const [id, [vendorModel, contextTokens]] of Object.entries(FLEET)) {
      const entry = byId.get(id);
      expect(entry, id).toBeDefined();
      expect(entry, id).toMatchObject({ vendor: 'openai-compatible', vendorModel, contextTokens });
      expect(entry?.capabilities, id).toEqual(expect.arrayContaining(['tools', 'images', 'reasoning']));
      expect(entry?.price, id).toMatchObject({ inputPerMTok: 0, outputPerMTok: 0 });
    }
  });

  it('no two modes send the same fleet name (a mode named by another would load the wrong context)', () => {
    const names = Object.keys(FLEET).map((id) => byId.get(id)?.vendorModel);
    expect(new Set(names).size).toBe(names.length);
  });

  it('the dead entries are gone, and no default chain prefers one', () => {
    for (const id of REMOVED) expect(byId.has(id), id).toBe(false);
    for (const ids of Object.values(PREFERRED_MODELS)) for (const id of ids) expect(REMOVED, id).not.toContain(id);
  });

  it('the local Inkling a live account still serves is kept', () => {
    expect(byId.get('openai/inkling-2-mini')?.vendorModel).toBe('inkling-2-mini');
  });
});
