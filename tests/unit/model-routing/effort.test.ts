/** Which models have an effort knob (packages/model-routing/src/effort.ts): the table the adapters and the UI share. */
import { effortKnob } from '@cuckcode/model-routing';
import { describe, expect, it } from 'vitest';

describe('effortKnob', () => {
  it('Anthropic: current models take output_config.effort, Haiku 4.5 and Sonnet 4.5 refuse it', () => {
    for (const model of [
      'claude-opus-5-5',
      'claude-sonnet-5-5',
      'claude-haiku-5-5',
      'claude-fable-5-2',
      'claude-opus-4-8',
      'claude-sonnet-4-6',
      'claude-opus-4-5',
    ])
      expect(effortKnob('anthropic', model), model).toBe('anthropic-effort');
    for (const model of ['claude-haiku-4-5', 'claude-sonnet-4-5-20250929', 'claude-opus-4-1', 'claude-3-5-sonnet'])
      expect(effortKnob('anthropic', model), model).toBeNull();
  });

  it('the others: reasoning models only; Ollama none', () => {
    expect(effortKnob('openai-compatible', 'gpt-5-mini')).toBe('openai-reasoning-effort');
    expect(effortKnob('openai-compatible', 'gpt-4o')).toBeNull();
    expect(effortKnob('fireworks', 'accounts/fireworks/models/glm-5p3-flash')).toBe('fireworks-reasoning-effort');
    expect(effortKnob('fireworks', 'accounts/fireworks/models/llama-v3p3-70b-instruct')).toBeNull();
    expect(effortKnob('local', 'qwen3-coder')).toBe('template-kwargs');
    expect(effortKnob('ollama', 'qwen3')).toBeNull();
  });
});
