/**
 * Step caching (A4g.2): a completed step is kept under a key made from WHAT it was asked (its kind, key, tier and
 * every input it was given), so an edited workflow re-runs only the steps whose inputs changed: an edited prompt
 * misses, and so does every step downstream whose prompt carries that step's new answer; an untouched step hits.
 *
 * Checks (`verify`) and waits are never cached: a check reads the files as they are now, and a wait is time. Nor are
 * calls and outputs (A4g.12): a call is a run of its own, and publishing an output is an event that starts others.
 * A question's answer is kept: asked the same thing again, the run does not ask the person twice.
 */
import type { Tier } from '@cuckcode/model-routing';
import { stepKey } from './needs.ts';
import type { StepResult, WorkflowNeed } from './types.ts';

/** Where completed steps are kept, per workflow (the server: a table; tests: a map). */
export interface StepCachePort {
  get(key: string): Promise<StepResult | null>;
  put(key: string, result: StepResult): Promise<void>;
}

export function memoryStepCache(): StepCachePort & { readonly entries: Map<string, StepResult> } {
  const entries = new Map<string, StepResult>();
  return {
    entries,
    get: (key) => Promise.resolve(entries.get(key) ?? null),
    put: (key, result) => {
      entries.set(key, result);
      return Promise.resolve();
    },
  };
}

/** JSON with sorted keys: the same value always prints the same. */
export function stableJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return typeof value === 'undefined' ? 'null' : JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  const record = value as Readonly<Record<string, unknown>>;
  return `{${Object.keys(record)
    .sort()
    .filter((key) => record[key] !== undefined)
    .map((key) => `${JSON.stringify(key)}:${stableJson(record[key])}`)
    .join(',')}}`;
}

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** What a step's cache key is made of; null for a step that is never cached. */
export function cacheMaterial(need: WorkflowNeed, tier: Tier | null): unknown {
  const key = stepKey(need.path, need.id);
  switch (need.kind) {
    case 'agent':
      return { v: 1, kind: 'agent', key, tier, prompt: need.prompt, system: need.system };
    case 'ask':
      return { v: 1, kind: 'ask', key, question: need.question, choices: need.choices };
    case 'verify':
    case 'wait':
    case 'call':
    case 'output':
      return null;
  }
}

/** The step's cache key, or null when it is never cached. `scope` names the workflow (one cache per workflow). */
export async function stepCacheKey(scope: string, need: WorkflowNeed, tier: Tier | null): Promise<string | null> {
  const material = cacheMaterial(need, tier);
  if (material === null) return null;
  return sha256(`${scope}\n${stableJson(material)}`);
}
