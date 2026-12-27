/**
 * The media fragment: the media proxy (the profile's avatar URL answers the portrait, every other URL the
 * placeholder), playback: an uploaded audio or video file is served from its own bytes (kept for the session),
 * with the sample captions for a video that has them, and the model proxy: every URL answers the generated sample
 * lamp (src/mocks/models.ts).
 */
import type { mediaApi } from '../../contract/index.ts';
import { PROFILE_AVATAR_MEDIA, PROFILE_AVATAR_URL } from '../../../mocks/person.mock.ts';
import { emptyModelGlb, sampleLampGlb } from '../../../mocks/models.ts';
import { SAMPLE_CAPTIONS_VTT } from '../../../mocks/video.mock.ts';
import { CAPTIONS_TYPE } from '../../contract/index.ts';
import { ApiFailure } from '../../errors.ts';
import type { MockFeature } from './context.ts';

/** Bytes of a base64 string (atob, not Uint8Array.fromBase64: that is too new for the WebKit/Firefox targets). */
function decodeBase64(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

export const createMediaMock: MockFeature<typeof mediaApi> = (mock) => ({
  proxyMedia: async ({ query }, ctx) => {
    const variants = mock.data.endpoints.proxyMedia;
    // The URL is not logged: it may identify a conversation (logging policy).
    const media = await mock.query('proxyMedia', undefined, null, ctx, variants, (mode) =>
      mode === 'empty' ? variants.empty : query.url === PROFILE_AVATAR_URL ? PROFILE_AVATAR_MEDIA : variants.populated,
    );
    return new Blob([decodeBase64(media.base64)], { type: media.mimeType });
  },
  fetchAttachmentMedia: ({ path }, ctx) => {
    const variants = mock.data.endpoints.fetchAttachmentMedia;
    return mock.query('fetchAttachmentMedia', path.attachmentId, path, ctx, variants, () => {
      const kept = mock.uploadedAudio.get(path.attachmentId);
      if (kept === undefined) throw new ApiFailure(variants.error.error);
      return kept;
    });
  },
  fetchCaptions: ({ path }, ctx) => {
    const variants = mock.data.endpoints.fetchCaptions;
    return mock.query('fetchCaptions', path.attachmentId, path, ctx, variants, () => {
      if (mock.attachments.get(path.attachmentId)?.hasCaptions !== true) throw new ApiFailure(variants.error.error);
      return new Blob([SAMPLE_CAPTIONS_VTT], { type: CAPTIONS_TYPE });
    });
  },
  proxyModel: async (_params, ctx) => {
    const variants = mock.data.endpoints.proxyModel;
    // Every URL answers the generated sample (the URL is not logged: it may identify a conversation).
    const model = await mock.query('proxyModel', undefined, null, ctx, variants, (mode) =>
      mode === 'empty' ? variants.empty : variants.populated,
    );
    return new Blob([model.model === 'empty' ? emptyModelGlb() : sampleLampGlb()], { type: model.mimeType });
  },
});
