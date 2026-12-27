/**
 * A Claude Code session's models (2026-11-28: "where is fable?"): every alias (each the newest of its family) and every version Claude Code takes by
 * its full name reach `claude --model` as they are, a 1M variant included; another vendor's model does not (the
 * message runs on this app's agent instead). And the vendors' effort: a level a model lacks runs as the nearest one
 * below it, as Claude Code does.
 */
import { describe, expect, it } from 'vitest';
import { CLAUDE_CODE_MODELS } from '../../../src/api/contract/index.ts';
import { anthropicEffortFields, openAiEffortFields } from '../../core/llm/effort.ts';
import { claudeCodeModelOf } from './on-claude-code.ts';

describe('the models a Claude Code session offers', () => {
  it('every one is taken by claude --model as it is: fable, opusplan, each version, a 1M variant', () => {
    for (const model of CLAUDE_CODE_MODELS) expect(claudeCodeModelOf(model.id), model.id).toBe(model.id);
    expect(CLAUDE_CODE_MODELS.map((model) => model.id)).toEqual(
      expect.arrayContaining([
        'fable',
        'opus',
        'sonnet',
        'haiku',
        'opusplan',
        'claude-fable-5-2',
        'claude-opus-4-6[1m]',
      ]),
    );
    // The app's catalogue id of a Claude model is Claude's too.
    expect(claudeCodeModelOf('anthropic/claude-opus-5-5')).toBe('claude-opus-5-5');
  });

  it('another vendor’s model is not a Claude Code model (it runs on the app’s agent)', () => {
    expect(claudeCodeModelOf('qwen3-coder')).toBeNull();
    expect(claudeCodeModelOf('fireworks/glm-5p3')).toBeNull();
    expect(claudeCodeModelOf('claude-opus-4-6[2m]')).toBeNull();
  });
});

describe('effort on the vendors', () => {
  it('Anthropic: xhigh where the model has it, high on Opus/Sonnet 4.6, low–high only on Opus 4.5', () => {
    expect(anthropicEffortFields('claude-opus-5-5', 'xhigh')).toEqual({ output_config: { effort: 'xhigh' } });
    expect(anthropicEffortFields('claude-fable-5-2', 'max')).toEqual({ output_config: { effort: 'max' } });
    expect(anthropicEffortFields('claude-opus-4-6', 'xhigh')).toEqual({ output_config: { effort: 'high' } });
    expect(anthropicEffortFields('claude-sonnet-4-6', 'max')).toEqual({ output_config: { effort: 'max' } });
    expect(anthropicEffortFields('claude-opus-4-5', 'xhigh')).toEqual({ output_config: { effort: 'high' } });
    expect(anthropicEffortFields('claude-sonnet-4-5', 'xhigh')).toEqual({});
  });

  it('a three-level vendor takes xhigh as high', () => {
    expect(openAiEffortFields('openai-compatible', 'gpt-5', 'xhigh')).toEqual({ reasoning_effort: 'high' });
  });
});
