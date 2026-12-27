/**
 * The forgiving worker-model match (./worker-match.ts) over the shipped catalogue's names: what a person or a parent
 * says ("qwen 3.8", "sonnet", "kimi k3") lands on one reachable model, said back as not exact; what names nothing, or
 * only an unreachable or closed model, is refused with the reachable near matches.
 */
import { describe, expect, it } from 'vitest';
import { matchWorkerModel, personAskedFor, wordsOf, type WorkerCatalogueModel } from './worker-match.ts';

const model = (modelId: string, displayName: string, tier: WorkerCatalogueModel['tier'], reachable = true) => ({
  modelId,
  displayName,
  tier,
  reachable,
});

const CATALOGUE: readonly WorkerCatalogueModel[] = [
  model('anthropic/claude-haiku-5-5', 'Claude Haiku 5.5', 'fast'),
  model('anthropic/claude-sonnet-5-5', 'Claude Sonnet 5.5', 'standard'),
  model('anthropic/claude-opus-5-5', 'Claude Opus 5.5', 'strong'),
  model('fireworks/qwen3-coder', 'Qwen3 Coder (Fireworks)', 'standard'),
  model('fireworks/kimi-k3', 'Kimi K3 (Fireworks)', 'strong'),
  model('fireworks/kimi-k3p1-pro', 'Kimi K3.1 Pro (Fireworks)', 'frontier'),
  model('ollama/qwen2.5-coder', 'Qwen2.5 Coder (local)', 'standard'),
  model('openai/gpt-5-mini', 'GPT-5 mini', 'fast', false),
];

const idOf = (asked: string, catalogue = CATALOGUE) => {
  const match = matchWorkerModel(asked, catalogue);
  return match.ok ? match.model.modelId : `refused:${match.reason}`;
};

describe('wordsOf', () => {
  it('reads vendor spellings as versions', () => {
    expect(wordsOf('fireworks/qwen3p8-coder')).toEqual({ alpha: ['fireworks', 'qwen', 'coder'], numbers: ['3.8'] });
    expect(wordsOf('claude-sonnet-5-5')).toEqual({ alpha: ['claude', 'sonnet'], numbers: ['5.5'] });
    expect(wordsOf('use the Qwen 3.8 model')).toEqual({ alpha: ['qwen'], numbers: ['3.8'] });
    expect(wordsOf('claude-opus-4-1-20250805').numbers).toEqual(['4.1', '20250805']);
  });
});

describe('matchWorkerModel', () => {
  it('matches an exact id or name, and says so', () => {
    const exact = matchWorkerModel('Claude Sonnet 5.5', CATALOGUE);
    expect(exact).toMatchObject({ ok: true, exact: true, model: { modelId: 'anthropic/claude-sonnet-5-5' } });
    expect(matchWorkerModel('fireworks/qwen3-coder', CATALOGUE)).toMatchObject({ ok: true, exact: true });
  });

  it('forgives: a family word, a version nearby, the newest when none is asked', () => {
    expect(idOf('sonnet')).toBe('anthropic/claude-sonnet-5-5');
    expect(idOf('qwen 3.8')).toBe('fireworks/qwen3-coder');
    expect(idOf('qwen')).toBe('fireworks/qwen3-coder');
    expect(idOf('qwen 2')).toBe('ollama/qwen2.5-coder');
    expect(idOf('kimi k3')).toBe('fireworks/kimi-k3');
    expect(idOf('kimi k3.1 pro')).toBe('fireworks/kimi-k3p1-pro');
    expect(idOf('anthro opus')).toBe('anthropic/claude-opus-5-5');
    const forgiven = matchWorkerModel('qwen 3.8', CATALOGUE);
    expect(forgiven).toMatchObject({ ok: true, exact: false, model: { asked: 'qwen 3.8', effort: null } });
  });

  it('refuses a whole major version away, with the family nearest first', () => {
    const far = matchWorkerModel('gpt 9', CATALOGUE);
    expect(far).toMatchObject({ ok: false, reason: 'unknown' });
    const refusedFar = matchWorkerModel('qwen 9', CATALOGUE);
    expect(refusedFar.ok ? [] : refusedFar.near.slice(0, 2).map((near) => near.modelId)).toEqual(
      expect.arrayContaining(['fireworks/qwen3-coder', 'ollama/qwen2.5-coder']),
    );
  });

  it('never picks an unreachable model, and says which way it is closed', () => {
    const unreachable = matchWorkerModel('gpt-5 mini', CATALOGUE);
    expect(unreachable).toMatchObject({ ok: false, reason: 'unreachable' });
    if (!unreachable.ok) expect(unreachable.near.map((near) => near.modelId)).not.toContain('openai/gpt-5-mini');
    const closed = CATALOGUE.map((entry) =>
      entry.modelId.startsWith('anthropic/')
        ? { ...entry, reachable: false, blocked: 'anthropic is blocked here' }
        : entry,
    );
    expect(matchWorkerModel('sonnet', closed)).toMatchObject({
      ok: false,
      reason: 'blocked',
      blocked: 'anthropic is blocked here',
    });
    expect(idOf('nothing like it')).toBe('refused:unknown');
  });
});

describe('versions with two-digit minors', () => {
  const glm = [model('v/glm-4p8', 'GLM 4.8', 'standard'), model('v/glm-4p10', 'GLM 4.10', 'standard')];
  it('reads 4.10 above 4.8, part by part', () => {
    expect(idOf('glm', glm)).toBe('v/glm-4p10');
    expect(idOf('glm 4.12', glm)).toBe('v/glm-4p10');
    expect(idOf('glm 4.8', glm)).toBe('v/glm-4p8');
  });
});

describe('personAskedFor: the person, not the parent, named the model', () => {
  it('opens only on the person’s own words: the model named, or "frontier"', () => {
    expect(personAskedFor('have kimi k3.1 pro do the parser', 'kimi k3.1 pro')).toBe(true);
    expect(personAskedFor('use a frontier model for this', null)).toBe(true);
    expect(personAskedFor('have qwen do it', 'kimi k3.1 pro')).toBe(false);
    expect(personAskedFor('have kimi k3 do it', 'kimi k3.1 pro')).toBe(false);
    expect(personAskedFor(null, 'kimi k3.1 pro')).toBe(false);
  });

  it('holds when every word and version the parent passed is in the person’s message', () => {
    expect(personAskedFor('have fable 5.1 write add() in math.ts', 'fable 5.1')).toBe(true);
    expect(personAskedFor('escalate to Kimi K3.1 Pro if it fails', 'kimi k3.1 pro')).toBe(true);
  });

  it('fails for words the person never used, another version, or no name at all', () => {
    expect(personAskedFor('have qwen 3.8 write add()', 'fable 5.1')).toBe(false);
    expect(personAskedFor('have fable write it', 'claude fable 5.1')).toBe(false);
    expect(personAskedFor('have fable 4 write it', 'fable 5.1')).toBe(false);
    expect(personAskedFor('use 5.1 for it', '5.1')).toBe(false);
  });
});
