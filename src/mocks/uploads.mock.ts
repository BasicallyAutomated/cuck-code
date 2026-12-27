/**
 * Stub data for uploads: what the mock answers for each step, and how it paces progress. ALL upload mock
 * data lives here. The attachment is a template: id, name, type and size are bound to the upload.
 */
import type { Attachment, UploadSession } from '../api/contract/index.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';
import { apiError } from './errors.ts';
import type { MockMutationVariants } from './types.ts';

/**
 * Uploaded audio the mock keeps, so `fetchAudio` plays a voice message's (or an audio file's) real bytes: at most
 * this many bytes in a session, the oldest dropped first (a dropped one plays the generated clip instead).
 */
export const MOCK_AUDIO_KEEP_BYTES = 32 * 1024 * 1024;

/** The same for uploaded masks (an inpaint reads its mask's pixels). */
export const MOCK_IMAGE_KEEP_BYTES = 8 * 1024 * 1024;

/** The same for any uploaded file (the Code tab's Upload puts a file's real bytes into the project). */
export const MOCK_FILE_KEEP_BYTES = 16 * 1024 * 1024;

/** Simulated chunk size and time per chunk (before `latencyScale`); at least MIN_STEPS progress events. */
export const MOCK_UPLOAD_TIMING = { chunkSizeBytes: 256 * 1024, chunkMs: 150, minSteps: 4 } as const;

export const createUploadMutation = {
  success: { uploadId: 'upload-template', chunkSizeBytes: MOCK_UPLOAD_TIMING.chunkSizeBytes },
  error: apiError('validation', 'This file type or size is not allowed.', 'mock-req-create-upload', false),
} satisfies MockMutationVariants<UploadSession>;

export const uploadChunkMutation = {
  success: null,
  error: apiError('network', 'The upload connection dropped.', 'mock-req-upload-chunk', true),
} satisfies MockMutationVariants<null>;

export const completeUploadMutation = {
  success: {
    id: 'att-template',
    name: 'file',
    mimeType: 'application/octet-stream',
    sizeBytes: 0,
    url: 'https://example.com/files/att-template',
    createdAt: new Date(MOCK_EPOCH_MS).toISOString(),
  },
  error: apiError('server', 'The file could not be processed.', 'mock-req-complete-upload', true),
} satisfies MockMutationVariants<Attachment>;

export const cancelUploadMutation = {
  success: null,
  error: apiError('not_found', 'Upload not found.', 'mock-req-cancel-upload', false),
} satisfies MockMutationVariants<null>;

export function createUploadMocks() {
  return {
    createUpload: createUploadMutation,
    uploadChunk: uploadChunkMutation,
    completeUpload: completeUploadMutation,
    cancelUpload: cancelUploadMutation,
  };
}
