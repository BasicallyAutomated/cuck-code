/**
 * The ⌘K palette finds memory notes and knowledge bases (the agents feature's manifest `search`, ./search.ts; it
 * found conversations only, overnight 2026-11-19), each while its workbench module shows.
 */
import { describe, expect, it } from 'vitest';
import { WORKBENCH } from '../../../../config/workbench.ts';
import { feature } from '../../../../src/features/agents/feature.ts';
import { searchKnowledgeBases, searchMemories } from '../../../../src/features/agents/search.ts';
import { createFakeApi } from '../../shell/harness.tsx';

describe('the palette’s memory and knowledge sources', () => {
  it('are the feature’s own, for the modules this build shows', () => {
    expect(feature.search?.map((source) => source.id)).toEqual([
      ...(WORKBENCH.memory === 'off' ? [] : ['agents.memories']),
      ...(WORKBENCH.knowledge === 'off' ? [] : ['agents.knowledgeBases']),
    ]);
  });

  it('find a note by its words and a knowledge base by its name or description', async () => {
    const api = createFakeApi({
      listSharedMemories: (query) =>
        Promise.resolve({
          memories: query.q === 'periwinkle' ? [{ id: 'm1', text: 'Canary: periwinkle-42' } as never] : [],
          next: null,
          counts: {} as never,
          pins: {} as never,
          profile: null,
        }),
      listKnowledgeBases: () =>
        Promise.resolve({ knowledgeBases: [{ id: 'k1', name: 'Night walk KB', description: 'amber' } as never] }),
    });
    const signal = new AbortController().signal;
    expect((await searchMemories('periwinkle', signal, api)).map((result) => result.title)).toEqual([
      'Canary: periwinkle-42',
    ]);
    expect((await searchKnowledgeBases('amber', signal, api)).map((result) => result.id)).toEqual(['k1']);
    // Negative control: a word nothing holds finds nothing.
    expect(await searchKnowledgeBases('zebra', signal, api)).toEqual([]);
  });
});
