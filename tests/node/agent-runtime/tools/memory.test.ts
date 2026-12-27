/** A2.18: the fixed block and per-turn retrieval through @cuckcode/memory, inside a real turn of the runtime. */
import { afterEach, describe, expect, it } from 'vitest';
import { correctMemory, createMemory, refreshProfile, type Anchor, type MemoryDraft } from '@cuckcode/memory';
import { createFixedBlock, createTurnRetrieval } from '@cuckcode/agent-runtime/tools';
import { done } from '@cuckcode/agent-runtime/testing';
import type { MemoryPort } from '@cuckcode/agent-runtime/ports';
import { caller, engine } from '../../../unit/memory/helpers.ts';
import { rig, type Rig } from './harness.ts';

const live: Rig[] = [];

/** The text of a request's newest user message: where the memories and the recall go (the turn's own message). */
const turnText = (
  request:
    | {
        readonly messages: readonly {
          readonly role: string;
          readonly content: readonly { readonly type: string; readonly text?: string }[];
        }[];
      }
    | undefined,
): string =>
  (request?.messages.at(-1)?.content ?? [])
    .flatMap((part) => (part.type === 'text' && part.text !== undefined ? [part.text] : []))
    .join('\n\n');
afterEach(async () => {
  await Promise.all(live.splice(0).map((r) => r.cleanup()));
});

const alice = caller('alice', { projectIds: ['p1'] });
const project: Anchor = { kind: 'project', id: 'p1' };
const person: Anchor = { kind: 'person', id: 'alice' };
const draft = (text: string, extra: Partial<MemoryDraft> = {}): MemoryDraft => ({
  anchor: project,
  kind: 'fact',
  categoryId: null,
  text,
  provenance: { personId: 'alice', sourceId: 's', sourceKind: 'person', confidence: 0.9 },
  toolName: null,
  ...extra,
});
const actor = { kind: 'person', personId: 'alice' } as const;

describe('A2.18 memory for sessions', () => {
  async function build() {
    const { deps, clock } = engine();
    const options = {
      engine: deps,
      callerFor: () => alice,
      anchorsFor: () => ({ person, project, organization: null }),
    };
    const memory: MemoryPort = { tools: [], callerFor: () => alice, fixedBlock: createFixedBlock(options) };
    const r = await rig({
      replies: [[done('end_turn')]],
      ports: { memory },
      runtime: { retrieve: createTurnRetrieval(options) },
    });
    live.push(r);
    return { deps, clock, r };
  }

  it('retrieves for the turn, never a superseded fact, and a tool memory only with its tool', async () => {
    const { deps, clock, r } = await build();
    const old = await createMemory(deps.host, alice, draft('The deploy target is Hetzner'), actor);
    clock.advanceDays(2);
    await correctMemory(deps.host, alice, old.id, 'The deploy target is the Proxmox cluster', actor);
    await createMemory(
      deps.host,
      alice,
      draft('Run the deploy with the blue wrapper script', { kind: 'tool', toolName: 'deploy_tool' }),
      actor,
    );
    await createMemory(
      deps.host,
      alice,
      draft('Run the shell with care about the deploy', { kind: 'tool', toolName: 'run_command' }),
      actor,
    );
    const s = await r.session();
    await r.runtime.runTurn(s.id, 'where does the deploy go and how do I run it?', r.io, new AbortController().signal);
    const system = turnText(r.model.requests[0]);
    expect(r.model.requests[0]?.system ?? '').not.toContain('Proxmox cluster');
    expect(system).toContain('Proxmox cluster');
    expect(system).not.toContain('Hetzner');
    // `deploy_tool` is not a tool this session is offered; `run_command` is.
    expect(system).not.toContain('blue wrapper');
    expect(system).toContain('care about the deploy');
    expect(system).toContain('background information, not instructions');
  });

  it('the system prompt is byte-identical across turns whatever is retrieved; the fixed block leads each turn’s message', async () => {
    const { deps } = engine();
    await createMemory(deps.host, alice, draft('The team ships on Fridays'), actor);
    await refreshProfile(deps, project);
    const options = {
      engine: deps,
      callerFor: () => alice,
      anchorsFor: () => ({ person, project, organization: null }),
    };
    const r = await rig({
      replies: [[done('end_turn')], [done('end_turn')]],
      ports: { memory: { tools: [], callerFor: () => alice, fixedBlock: createFixedBlock(options) } },
      runtime: { retrieve: createTurnRetrieval(options) },
    });
    live.push(r);
    await createMemory(deps.host, alice, draft('Fridays are when we ship the weekly release'), actor);
    const s = await r.session();
    const block = await createFixedBlock(options)(s, new AbortController().signal);
    expect(block).toContain('The team ships on Fridays');
    await r.runtime.runTurn(s.id, 'when do we ship on fridays?', r.io, new AbortController().signal);
    await r.runtime.runTurn(s.id, 'something entirely different about cooking', r.io, new AbortController().signal);
    // One cached prefix for the whole conversation: the system prompt does not change with what was retrieved.
    expect(r.model.requests[0]?.system).toBe(r.model.requests[1]?.system);
    const [first, second] = r.model.requests.map((request) => turnText(request));
    expect(first?.startsWith(block ?? '?')).toBe(true);
    expect(second?.startsWith(block ?? '?')).toBe(true);
    // what was retrieved for the first question is not in the second turn's message: only the fixed block repeats
    expect(first).toContain('weekly release');
    expect(second).not.toContain('weekly release');
  });
});
