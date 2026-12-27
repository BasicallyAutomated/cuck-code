/**
 * Playback in the mock (`fetchAttachmentMedia`, `fetchCaptions`): sample captions for uploaded videos, and the
 * variants. The gallery's sample video is ./sample-video.ts.
 */

import { CAPTIONS_TYPE } from '../api/contract/index.ts';
import { apiError } from './errors.ts';
import type { MockVariants } from './types.ts';

/** The sample video's captions (WebVTT); the mock serves them for every uploaded video too. */
export const SAMPLE_CAPTIONS_VTT = [
  'WEBVTT',
  '',
  '00:00.000 --> 00:01.500',
  'Here is the light over the harbour this morning.',
  '',
  '00:01.500 --> 00:03.000',
  'It changes every minute.',
  '',
].join('\n');

/** A MIME type's start that marks a video (uploads of these get captions in the mock). */
export const VIDEO_PREFIX = 'video/';

/** The playback endpoints' variants (`fetchAttachmentMedia`, `fetchCaptions`): the bytes are the upload's own. */
export function createPlaybackMocks() {
  return {
    fetchAttachmentMedia: {
      populated: { mimeType: VIDEO_PREFIX + 'webm' },
      empty: { mimeType: VIDEO_PREFIX + 'webm' },
      error: apiError('not_found', 'This file can’t be played.', 'mock-req-attachment-media', false),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<{ readonly mimeType: string }>,
    fetchCaptions: {
      populated: { mimeType: CAPTIONS_TYPE },
      empty: { mimeType: CAPTIONS_TYPE },
      error: apiError('not_found', 'This file has no captions.', 'mock-req-captions', false),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<{ readonly mimeType: string }>,
  };
}
