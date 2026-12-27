/**
 * Media proxy over HTTP: only the raster types in MEDIA_PROXY_TYPES are accepted (asked for in `Accept`,
 * checked on the answer). SVG is refused: it can carry script, and the UI turns the Blob into a same-origin
 * blob: URL. Workers have no DOM to sanitize it with, so a proxy that wants to serve SVG must rasterize it. The
 * model proxy accepts only glTF (MODEL_PROXY_TYPES), checked the same way.
 */
import {
  CAPTIONS_TYPE,
  MEDIA_PROXY_TYPES,
  MODEL_PROXY_TYPES,
  PLAYABLE_MEDIA_TYPES,
  type mediaApi,
} from '../../contract/index.ts';
import { ApiFailure } from '../../errors.ts';
import { typedBlobRoute } from './blob.ts';
import { mimeEssence } from '../mime.ts';
import type { HttpRoutesFor } from './types.ts';

const IMAGE_TYPES: ReadonlySet<string> = new Set(MEDIA_PROXY_TYPES);
const ACCEPT = MEDIA_PROXY_TYPES.join(', ');
const HEADER = { contentType: 'content-type' } as const;
const DETAIL = {
  notImage: 'expected a raster image response',
  notPlayable: 'expected an audio or video response',
  notCaptions: 'expected a WebVTT response',
  notModel: 'expected a glTF model response',
} as const;

export const mediaHttp = {
  // The URL is not logged: it may identify a conversation (logging policy).
  proxyMedia: (http, params, ctx) =>
    http.logged('proxyMedia', null, ctx, async (signal) => {
      const response = await http.request('proxyMedia', params, signal, { accept: ACCEPT });
      const type = mimeEssence(response.headers.get(HEADER.contentType));
      if (!IMAGE_TYPES.has(type)) throw new ApiFailure(http.detail('unknown', DETAIL.notImage, response));
      let blob: Blob;
      try {
        blob = await response.blob();
      } catch (error) {
        throw http.networkFailure(error, signal);
      }
      // Typed with the checked essence, so a blob: URL made from it is served as exactly that type.
      return blob.type === type ? blob : blob.slice(0, blob.size, type);
    }),
  fetchAttachmentMedia: typedBlobRoute('fetchAttachmentMedia', PLAYABLE_MEDIA_TYPES, DETAIL.notPlayable),
  fetchCaptions: typedBlobRoute('fetchCaptions', [CAPTIONS_TYPE], DETAIL.notCaptions),
  // The URL is not logged (only path params are, and this route has none).
  proxyModel: typedBlobRoute('proxyModel', MODEL_PROXY_TYPES, DETAIL.notModel),
} satisfies HttpRoutesFor<typeof mediaApi>;
