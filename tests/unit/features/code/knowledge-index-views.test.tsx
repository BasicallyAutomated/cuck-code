/**
 * Knowledge › Index and Systems (A5.39) against the in-process mock backend (src/mocks/knowledge-index.mock.ts):
 *
 *  - the index status: its four states; files, the rules that left files out (no silent cap), the cut files, meaning
 *    search, symbols, systems, the reranker; Re-index queued;
 *  - the search: a query's hits as pointers (path:lines, symbol, systems) that open the file at their line; a query
 *    matching nothing says so; the report's notes (reranked);
 *  - the systems: their four states; status, kind, roots, other names and counts; Confirm on a suggested one; Detect
 *    again says how many are new; a file's systems with where each came from.
 */
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createInProcessApiClient, type ApiClientHandle } from '../../../../src/api/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { IndexStatus } from '../../../../src/features/code/views/knowledge/IndexStatus.tsx';
import { KnowledgeSearch } from '../../../../src/features/code/views/knowledge/KnowledgeSearch.tsx';
import { Systems } from '../../../../src/features/code/views/knowledge/Systems.tsx';
import { SAMPLE_PROJECT_ID } from '../../../../src/mocks/code.mock.ts';
import { SAMPLE_KNOWLEDGE_INDEX } from '../../../../src/mocks/knowledge-index.mock.ts';
import type { MockScenario } from '../../../../src/mocks/scenario.ts';
import { createTestServices, TestProviders } from '../../shell/harness.tsx';

const handles: ApiClientHandle[] = [];
afterEach(() => {
  cleanup();
  for (const handle of handles.splice(0)) handle.dispose();
});

function renderWith(scenario: MockScenario, node: React.ReactNode) {
  const handle = createInProcessApiClient({ scenario, seed: 1, deltaSink: () => undefined, latencyScale: 0 });
  handles.push(handle);
  render(
    <TestProviders services={createTestServices({ api: handle.client, apiHandle: handle })}>{node}</TestProviders>,
  );
}

const populated: MockScenario = { global: 'populated', endpoints: {} };

describe('Knowledge › Index: the status', () => {
  it('loading: a busy region', async () => {
    renderWith(
      { global: null, endpoints: { getKnowledgeIndex: { variant: 'loading' } } },
      <IndexStatus projectId={SAMPLE_PROJECT_ID} />,
    );
    const region = await screen.findByRole('region', { name: t('code.knowledge.index.label') });
    expect(region.getAttribute('aria-busy')).toBe('true');
  });

  it('error: says the index could not load', async () => {
    renderWith(
      { global: null, endpoints: { getKnowledgeIndex: { variant: 'error' } } },
      <IndexStatus projectId={SAMPLE_PROJECT_ID} />,
    );
    expect(await screen.findByText(t('code.knowledge.index.errorTitle'))).toBeTruthy();
  });

  it('empty: not indexed yet, said in words', async () => {
    renderWith(
      { global: null, endpoints: { getKnowledgeIndex: { variant: 'empty' } } },
      <IndexStatus projectId={SAMPLE_PROJECT_ID} />,
    );
    expect(await screen.findByText(t('code.knowledge.index.empty.title'))).toBeTruthy();
  });

  it('populated: everything counted and every left-out rule named; Re-index queues', async () => {
    renderWith(populated, <IndexStatus projectId={SAMPLE_PROJECT_ID} />);
    const files = SAMPLE_KNOWLEDGE_INDEX.files;
    expect(
      await screen.findByText(
        t('code.knowledge.index.filesValue', {
          indexed: files.indexed,
          total: files.total,
          pending: files.pending,
          lexicalOnly: files.lexicalOnly,
          skipped: files.skipped,
        }),
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(
        t('code.knowledge.index.skippedCount', { rule: t('code.knowledge.index.skippedRule.binary'), count: 41 }),
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(
        t('code.knowledge.index.skippedCount', { rule: t('code.knowledge.index.skippedRule.generated'), count: 14 }),
      ),
    ).toBeTruthy();
    expect(screen.getByText(/qwen3-reranker-8b/)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: t('code.knowledge.index.truncatedShow') }));
    expect(await screen.findByText('fixtures/huge-dump.txt')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: t('code.knowledge.index.reindex') }));
    expect(await screen.findByText(t('code.knowledge.index.reindexQueued'))).toBeTruthy();
  });
});

describe('Knowledge › Index: the search', () => {
  it('hits are pointers that open the file at their line; the report says it was reranked', async () => {
    const onOpen = vi.fn();
    renderWith(populated, <KnowledgeSearch projectId={SAMPLE_PROJECT_ID} onOpen={onOpen} />);
    await userEvent.type(screen.getByRole('searchbox', { name: t('code.knowledge.search.query') }), 'joinRoom');
    await userEvent.click(screen.getByRole('button', { name: t('code.knowledge.search.run') }));
    const list = await screen.findByRole('list', { name: t('code.knowledge.search.resultsLabel') });
    expect(within(list).getByText('apps/server/src/rooms/join.ts:12-48')).toBeTruthy();
    expect(within(list).getByText('function joinRoom')).toBeTruthy();
    expect(within(list).getByText('~plugin:tabletop')).toBeTruthy();
    await userEvent.click(
      within(list).getAllByRole('button', { name: t('code.knowledge.search.open') })[0] as HTMLElement,
    );
    expect(onOpen).toHaveBeenCalledWith('apps/server/src/rooms/join.ts', 12);
    expect(screen.getByText(t('code.knowledge.search.reranked'))).toBeTruthy();
  });

  it('a query matching nothing says so', async () => {
    renderWith(populated, <KnowledgeSearch projectId={SAMPLE_PROJECT_ID} />);
    await userEvent.type(screen.getByRole('searchbox', { name: t('code.knowledge.search.query') }), 'zzqx');
    await userEvent.click(screen.getByRole('button', { name: t('code.knowledge.search.run') }));
    expect(await screen.findByText(t('code.knowledge.search.empty.title'))).toBeTruthy();
  });
});

describe('Knowledge › Systems', () => {
  it('loading and error states', async () => {
    renderWith(
      { global: null, endpoints: { listKnowledgeSystems: { variant: 'loading' } } },
      <Systems projectId={SAMPLE_PROJECT_ID} />,
    );
    const region = await screen.findByRole('region', { name: t('code.knowledge.systems.label') });
    expect(region.getAttribute('aria-busy')).toBe('true');
    cleanup();
    renderWith(
      { global: null, endpoints: { listKnowledgeSystems: { variant: 'error' } } },
      <Systems projectId={SAMPLE_PROJECT_ID} />,
    );
    expect(await screen.findByText(t('code.knowledge.systems.errorTitle'))).toBeTruthy();
  });

  it('empty: no systems yet, and Detect again still offered', async () => {
    renderWith(
      { global: null, endpoints: { listKnowledgeSystems: { variant: 'empty' } } },
      <Systems projectId={SAMPLE_PROJECT_ID} />,
    );
    expect(await screen.findByText(t('code.knowledge.systems.empty.title'))).toBeTruthy();
    expect(screen.getByRole('button', { name: t('code.knowledge.systems.detect') })).toBeTruthy();
  });

  it('populated: status, kind, roots, names and counts; Confirm a suggestion; Detect again counts the new', async () => {
    renderWith(populated, <Systems projectId={SAMPLE_PROJECT_ID} />);
    const list = await screen.findByRole('list', { name: t('code.knowledge.systems.label') });
    expect(within(list).getByText('server')).toBeTruthy();
    expect(within(list).getByText(t('code.knowledge.systems.roots', { roots: 'apps/server' }))).toBeTruthy();
    expect(within(list).getByText(t('code.knowledge.systems.counts', { files: 412, symbols: 2310 }))).toBeTruthy();
    expect(within(list).getAllByText(t('code.knowledge.systems.status.suggested'))).toHaveLength(1);
    await userEvent.click(
      within(list).getByRole('button', { name: t('code.knowledge.systems.actions', { name: 'ui' }) }),
    );
    await userEvent.click(await screen.findByRole('menuitem', { name: t('code.knowledge.systems.confirm') }));
    await waitFor(() => {
      expect(
        within(screen.getByRole('list', { name: t('code.knowledge.systems.label') })).queryByText(
          t('code.knowledge.systems.status.suggested'),
        ),
      ).toBeNull();
    });
    await userEvent.click(screen.getByRole('button', { name: t('code.knowledge.systems.detect') }));
    expect(await screen.findByText(t('code.knowledge.systems.detected', { count: 1 }))).toBeTruthy();
  });

  it('a file’s systems say where each came from', async () => {
    renderWith(populated, <Systems projectId={SAMPLE_PROJECT_ID} />);
    await screen.findByRole('list', { name: t('code.knowledge.systems.label') });
    await userEvent.type(
      screen.getByRole('textbox', { name: t('code.knowledge.systems.file.path') }),
      'apps/server/src/rooms/join.ts',
    );
    await userEvent.click(screen.getByRole('button', { name: t('code.knowledge.systems.file.show') }));
    expect(
      await screen.findByText(
        t('code.knowledge.systems.file.assignment', {
          role: t('code.knowledge.systems.file.role.home'),
          key: 'server',
          source: t('code.knowledge.systems.file.source.path-rule'),
          confidence: '0.95',
        }),
      ),
    ).toBeTruthy();
    expect(
      screen.getByRole('button', { name: t('code.knowledge.systems.file.remove', { key: 'server' }) }),
    ).toBeTruthy();
  });
});
