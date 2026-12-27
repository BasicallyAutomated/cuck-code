/**
 * Image generation's server state, shared by the Images tab and the chat's image replies (capability
 * `media.imageGeneration`): the query keys (all under `images`) and the queries both use, so their caches meet.
 * Light on purpose (no React): the Images tab's manifest imports it for its prefetch.
 */
import { queryOptions } from '@tanstack/react-query';
import type { Id } from '../../api/contract/index.ts';
import type { ApiClient } from '../../api/index.ts';
import { collectionQueryOptions } from '../shell/collection-query.ts';

export const IMAGES_KEYS = {
  all: ['images'] as const,
  generations: ['images', 'generations'] as const,
  gallery: ['images', 'gallery'] as const,
  generation: (id: Id) => ['images', 'generation', id] as const,
  /** The pictures' bytes (src/app/media/blob-urls.ts adds the id). */
  content: ['images', 'content'] as const,
} as const;

export const IMAGES_MUTATIONS = {
  generate: ['images', 'generate'] as const,
  select: ['images', 'select'] as const,
  edit: ['images', 'edit'] as const,
  remove: ['images', 'delete'] as const,
} as const;

/** The generations, newest first ("Load more" walks older): the Images tab's primary query. */
export function imageGenerationsQuery(api: ApiClient) {
  return collectionQueryOptions(IMAGES_KEYS.generations, (query, options) => api.listImageGenerations(query, options));
}

/** Every picture, newest first (the gallery). */
export function imageGalleryQuery(api: ApiClient) {
  return collectionQueryOptions(IMAGES_KEYS.gallery, (query, options) => api.listImages(query, options));
}

/** One generation (a reply's card, or after an action). */
export function imageGenerationQuery(api: ApiClient, id: Id) {
  return queryOptions({
    queryKey: IMAGES_KEYS.generation(id),
    queryFn: ({ signal }) => api.getImageGeneration(id, { signal }),
  });
}
