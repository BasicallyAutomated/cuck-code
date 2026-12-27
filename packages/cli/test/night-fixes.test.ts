/**
 * The overnight CLI fixes (2026-11-19), each with its negative control: a model word resolves to a catalogue id or is
 * refused (a bare id used to be dropped and Sonnet answered), and an edit's change is shown in the permission
 * question (a real session showed only the path).
 */
import { describe, expect, it } from 'vitest';
import { findModel, modelListLine, type CliModelList } from '../src/models.ts';
import { editChangeLines } from '../src/tui/PermissionPrompt.tsx';

const LIST: CliModelList = {
  catalogue: true,
  models: [
    { id: 'anthropic/claude-haiku-5-5', name: 'Claude Haiku', available: true },
    { id: 'anthropic/claude-sonnet-5-5', name: 'Claude Sonnet', available: true },
    { id: 'fireworks/glm-5p3', name: 'GLM 5.3 (Fireworks)', available: false },
    { id: 'openai/glm-5p3', name: 'GLM elsewhere', available: false },
  ],
};

describe('model words (--model, the model setting, /model)', () => {
  it('takes the full id, the id without its vendor, or the display name', () => {
    expect(findModel(LIST, 'anthropic/claude-haiku-5-5')?.id).toBe('anthropic/claude-haiku-5-5');
    expect(findModel(LIST, 'claude-haiku-5-5')?.id).toBe('anthropic/claude-haiku-5-5');
    expect(findModel(LIST, 'Claude Sonnet')?.id).toBe('anthropic/claude-sonnet-5-5');
    expect(findModel(LIST, 'haiku')?.id).toBe('anthropic/claude-haiku-5-5');
  });

  it('refuses a word that names none, or two (negative control)', () => {
    expect(findModel(LIST, 'no-such-model')).toBeNull();
    expect(findModel(LIST, 'glm-5p3')).toBeNull();
    expect(findModel(LIST, 'claude')).toBeNull();
    expect(findModel(LIST, '')).toBeNull();
  });

  it('lists the usable models first and marks the rest', () => {
    expect(modelListLine(LIST, 'no key')).toBe(
      'anthropic/claude-haiku-5-5, anthropic/claude-sonnet-5-5, fireworks/glm-5p3 (no key), openai/glm-5p3 (no key)',
    );
  });
});

describe('an edit asked about shows its change', () => {
  it('fs.edit edits as - old / + new lines', () => {
    const call = {
      tool: 'fs.edit',
      input: { path: 'math.js', baseEtag: 'e', edits: [{ oldText: 'return a - b;', newText: 'return a + b;' }] },
    };
    expect(editChangeLines(call)).toEqual(['- return a - b;', '+ return a + b;']);
  });

  it('a patch keeps its hunk lines and drops the headers', () => {
    const call = { tool: 'fs.edit', input: { path: 'a', baseEtag: 'e', patch: '--- a\n+++ a\n@@ -1 +1 @@\n-x\n+y\n' } };
    expect(editChangeLines(call)).toEqual(['-x', '+y']);
  });

  it('fs.write shows the new content', () => {
    expect(editChangeLines({ tool: 'fs.write', input: { path: 'n.txt', content: 'one\ntwo\n' } })).toEqual([
      '+ one',
      '+ two',
    ]);
  });

  it('shows nothing for a call it cannot read (negative control)', () => {
    expect(editChangeLines(null)).toEqual([]);
    expect(editChangeLines({ tool: 'cmd.run', input: { command: 'ls' } })).toEqual([]);
    expect(editChangeLines({ tool: 'fs.edit', input: 'garbage' })).toEqual([]);
  });
});
