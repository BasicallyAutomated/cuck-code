import type { Id } from './common.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';

/**
 * Media proxy (`GET /v1/media/proxy?url=…`, see docs/api-contract.md): the image types it may answer.
 * Raster only. SVG can carry script, and the UI shows the result from a same-origin blob: URL, so a proxy
 * that wants to serve SVG must rasterize it. HttpBackend asks for and accepts exactly these; the mock
 * placeholders are typed with them.
 */
export const MEDIA_PROXY_TYPES = ['image/avif', 'image/webp', 'image/png', 'image/jpeg', 'image/gif'] as const;

export type MediaProxyType = (typeof MEDIA_PROXY_TYPES)[number];

/** The audio and video types `fetchAttachmentMedia` may answer (played from a blob: URL in place). */
export const PLAYABLE_MEDIA_TYPES = [
  'video/mp4',
  'video/webm',
  'audio/webm',
  'audio/ogg',
  'audio/mp4',
  'audio/mpeg',
  'audio/wav',
] as const;

export type PlayableMediaType = (typeof PLAYABLE_MEDIA_TYPES)[number];

/** The captions type `fetchCaptions` answers. */
export const CAPTIONS_TYPE = 'text/vtt';

/**
 * The 3D model types the model proxy (`GET /v1/media/proxy/model?url=…`, capability `threeD`) may answer: glTF 2.0,
 * binary (GLB) or JSON. A JSON file must be self-contained (its buffers and pictures as data: URIs, or none): the
 * view refuses one that names other files, since a blob has no folder to resolve them against.
 */
export const MODEL_PROXY_TYPES = ['model/gltf-binary', 'model/gltf+json'] as const;

export type ModelProxyType = (typeof MODEL_PROXY_TYPES)[number];

export const mediaApi = defineApi({
  endpoints: {
    /** Answers raster image bytes (a Blob on the client), never JSON. */
    proxyMedia: endpoint.get('/v1/media/proxy').query<{ readonly url: string }>().returns<Blob>(),
    /** An audio or video attachment's bytes, to play in place (capability `media.videoPlayback`). */
    fetchAttachmentMedia: endpoint.get('/v1/attachments/:attachmentId/content').returns<Blob>(),
    /** An attachment's captions (WebVTT), when `Attachment.hasCaptions`. */
    fetchCaptions: endpoint.get('/v1/attachments/:attachmentId/captions').returns<Blob>(),
    /** Answers a remote 3D model's bytes (glTF binary or JSON: MODEL_PROXY_TYPES), never JSON of ours. */
    proxyModel: endpoint.get('/v1/media/proxy/model').query<{ readonly url: string }>().returns<Blob>(),
  },
  client: ({ request }) => ({
    /** Fetch a remote image through the backend media proxy (CSP keeps img-src to self/blob:). */
    fetchImage: (url: string, options?: RequestOptions) => request('proxyMedia', { query: { url } }, options),
    fetchAttachmentMedia: (attachmentId: Id, options?: RequestOptions) =>
      request('fetchAttachmentMedia', { path: { attachmentId } }, options),
    fetchCaptions: (attachmentId: Id, options?: RequestOptions) =>
      request('fetchCaptions', { path: { attachmentId } }, options),
    /** Fetch a remote 3D model through the backend media proxy (the 3D view parses it from the Blob). */
    fetchModel: (url: string, options?: RequestOptions) => request('proxyModel', { query: { url } }, options),
  }),
});
