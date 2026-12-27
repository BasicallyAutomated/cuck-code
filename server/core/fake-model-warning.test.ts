/**
 * The engine's start line about the fake test model (CLI hunt 19, overnight 2026-11-19): it was logged at every CLI
 * start, keys and all. It is said only when a chat with no model picked is answered by the fake model.
 */
import { describe, expect, it } from 'vitest';
import { loadConfig } from './config.ts';
import { createGateway } from './llm/gateway.ts';
import { answersWithFakeModel } from './server.ts';

const gateway = (env: Record<string, string>) =>
  createGateway(loadConfig({ NODE_ENV: 'test', DATABASE_URL: 'sqlite::memory:', LLM_FAKE_DELAY_MS: '0', ...env }));

describe('answersWithFakeModel', () => {
  it('is true with no vendor key and no pin, and when the fake model is the named default', () => {
    expect(answersWithFakeModel(gateway({}))).toBe(true);
    expect(
      answersWithFakeModel(
        gateway({ ANTHROPIC_API_KEY: 'sk-ant-test', LLM_MODELS: 'fake/echo', LLM_DEFAULT_MODEL: 'fake/echo' }),
      ),
    ).toBe(true);
  });

  it('is false once a vendor key answers by default (the CLI start), or a real model is pinned', () => {
    expect(answersWithFakeModel(gateway({ ANTHROPIC_API_KEY: 'sk-ant-test' }))).toBe(false);
    expect(answersWithFakeModel(gateway({ FIREWORKS_API_KEY: 'fw-test' }))).toBe(false);
    expect(answersWithFakeModel(gateway({ LLM_MODELS: 'ollama/llama3' }))).toBe(false);
  });
});
