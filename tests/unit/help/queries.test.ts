/**
 * Help's sources (src/app/help/queries.ts): articles about a feature the build does not ship are left out, and a
 * remote source that fails falls back to the shipped files.
 */
import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';
import { changelogQuery, helpIndexQuery, shipsWith } from '../../../src/app/help/queries.ts';
import { createFakeApi } from '../shell/harness.tsx';

vi.mock('../../../config/help.ts', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../../config/help.ts')>();
  return { ...original, HELP_SOURCE: { articles: 'remote', changelog: 'remote' } };
});

describe('help sources', () => {
  it('shows an article only while one of its features ships (or it names none)', () => {
    expect(shipsWith({ features: [] }, ['chat'])).toBe(true);
    expect(shipsWith({ features: ['files'] }, ['chat'])).toBe(false);
    expect(shipsWith({ features: ['files', 'chat'] }, ['chat'])).toBe(true);
  });

  it('asks the backend, and falls back to the shipped files when it cannot answer', async () => {
    const queryClient = new QueryClient();
    const remote = createFakeApi({
      listHelpArticles: () =>
        Promise.resolve({
          articles: [
            {
              id: 'cms',
              title: 'From the CMS',
              summary: '',
              category: 'basics',
              keywords: [],
              features: [],
              related: [],
              updated: null,
              order: 1,
            },
          ],
        }),
      getChangelog: () => Promise.reject(new Error('down')),
    });
    const index = await queryClient.query(helpIndexQuery(remote));
    expect(index.map((entry) => entry.id)).toEqual(['cms']);

    const failing = createFakeApi({ listHelpArticles: () => Promise.reject(new Error('down')) });
    const fallback = await new QueryClient().query(helpIndexQuery(failing));
    expect(fallback.some((entry) => entry.id === 'getting-started')).toBe(true);

    const releases = await queryClient.query(changelogQuery(remote));
    expect(releases.length).toBeGreaterThan(0);
  });
});
