/**
 * Help's queries (capability group `help`): one place owns each key and source, so the help panel, the page header's
 * "?", the settings section and What's new share one cache entry each.
 *
 * Sources (config/help.ts › HELP_SOURCE): `local` reads the files the app ships (help/*.md, CHANGELOG.md; each its
 * own lazy chunk); `remote` asks the backend (a CMS behind the contract) and falls back to the local files when it
 * cannot answer, so help never disappears with the network.
 *
 * Articles about features this build does not ship (front matter `features`, none of them enabled) are left out, so
 * `pnpm feature:remove <id>` needs no help edit to stay consistent.
 */
import { queryOptions } from '@tanstack/react-query';
import { HELP_SOURCE } from '../../../config/help.ts';
import type { ApiClient } from '../../api/index.ts';
import { LOCALE } from '../../copy/index.ts';
import type { HelpArticleFields, ReleaseNotes } from '../../lib/help-content.ts';
import { ENABLED_FEATURES } from '../features/registry.ts';

export const HELP_KEY = ['help'] as const;

/** An article as help lists it: the metadata, and the body when the source gave it with the index (local files). */
export type HelpEntry = Omit<HelpArticleFields, 'body'> & { readonly body?: string };

/** Shown only while it is about nothing in particular, or about a feature this build ships. */
export function shipsWith(entry: Pick<HelpEntry, 'features'>, enabled: readonly string[] = ENABLED_FEATURES): boolean {
  return entry.features.length === 0 || entry.features.some((feature) => enabled.includes(feature));
}

async function localIndex(): Promise<HelpEntry[]> {
  const { localArticles } = await import('./local-articles.ts');
  return localArticles();
}

export const helpIndexQuery = (api: ApiClient) =>
  queryOptions({
    queryKey: [...HELP_KEY, 'index', HELP_SOURCE.articles, LOCALE],
    queryFn: async ({ signal }): Promise<readonly HelpEntry[]> => {
      let entries: readonly HelpEntry[];
      if (HELP_SOURCE.articles === 'remote') {
        try {
          entries = (await api.listHelpArticles({ locale: LOCALE }, { signal })).articles;
        } catch (error) {
          if (signal.aborted) throw error;
          entries = await localIndex();
        }
      } else {
        entries = await localIndex();
      }
      return entries.filter((entry) => shipsWith(entry)).toSorted((a, b) => a.order - b.order);
    },
    staleTime: HELP_SOURCE.articles === 'local' ? Number.POSITIVE_INFINITY : 10 * 60_000,
  });

/** One article with its body: from the index when it carries bodies (local), else from the backend. */
export const helpArticleQuery = (api: ApiClient, id: string, index: readonly HelpEntry[] | undefined) =>
  queryOptions({
    queryKey: [...HELP_KEY, 'article', HELP_SOURCE.articles, LOCALE, id],
    queryFn: async ({ signal }): Promise<HelpEntry | null> => {
      const known = index?.find((entry) => entry.id === id);
      if (known?.body !== undefined) return known;
      if (HELP_SOURCE.articles === 'remote') {
        try {
          return await api.getHelpArticle(id, { locale: LOCALE }, { signal });
        } catch (error) {
          if (signal.aborted) throw error;
        }
      }
      return (await localIndex()).find((entry) => entry.id === id) ?? null;
    },
    enabled: index !== undefined,
    staleTime: HELP_SOURCE.articles === 'local' ? Number.POSITIVE_INFINITY : 10 * 60_000,
  });

/** A release as What's new shows it; `image.remote` pictures load through the media proxy. */
export interface Release extends Omit<ReleaseNotes, 'image'> {
  readonly image: { readonly src: string; readonly alt: string; readonly remote: boolean } | null;
}

async function localChangelog(): Promise<Release[]> {
  const { localReleases } = await import('./local-changelog.ts');
  return localReleases().map((release) => ({
    ...release,
    // A path in the changelog is relative to the site root (public/); a full URL is remote.
    image:
      release.image === null
        ? null
        : release.image.src.startsWith('https:')
          ? { ...release.image, remote: true }
          : { alt: release.image.alt, src: `/${release.image.src.replace(/^\/+/, '')}`, remote: false },
  }));
}

export const changelogQuery = (api: ApiClient) =>
  queryOptions({
    queryKey: [...HELP_KEY, 'changelog', HELP_SOURCE.changelog, LOCALE],
    queryFn: async ({ signal }): Promise<readonly Release[]> => {
      if (HELP_SOURCE.changelog === 'remote') {
        try {
          const { releases } = await api.getChangelog({ locale: LOCALE }, { signal });
          return releases.map((release) => ({
            ...release,
            image: release.image === null ? null : { src: release.image.url, alt: release.image.alt, remote: true },
          }));
        } catch (error) {
          if (signal.aborted) throw error;
        }
      }
      return localChangelog();
    },
    staleTime: HELP_SOURCE.changelog === 'local' ? Number.POSITIVE_INFINITY : 10 * 60_000,
  });
