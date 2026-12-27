/**
 * The mock upload: no bytes go anywhere; progress is simulated chunk by chunk (MOCK_UPLOAD_TIMING) and the
 * result is the attachment template bound to the file. The `?mock=` grammar addresses it as `createUpload`
 * (`error`: refused at once, `loading`: never progresses, `slow`: 4× slower chunks).
 */
import type { Attachment, UploadOutcome } from '../../contract/index.ts';
import { ApiFailure } from '../../errors.ts';
import type { UploadStartParams } from '../../protocol.ts';
import { MOCK_TIMING } from '../../../mocks/timing.ts';
import { MOCK_UPLOAD_TIMING } from '../../../mocks/uploads.mock.ts';
import type { UploadContext } from '../backend.ts';
import { pendUntilAborted, sleep } from '../delay.ts';
import { mutationBehavior } from '../mock-scenario.ts';
import { VIDEO_PREFIX } from '../../../mocks/video.mock.ts';
import type { MockContext } from './context.ts';

export async function runMockUpload(
  mock: MockContext,
  params: UploadStartParams,
  ctx: UploadContext,
  register: (attachment: Attachment) => void,
): Promise<UploadOutcome> {
  const { createUpload, completeUpload } = mock.data.endpoints;
  try {
    // Names are user data: only the upload id is logged.
    return await mock.run('createUpload', { uploadId: params.uploadId }, ctx, async (signal) => {
      const behavior = mutationBehavior(mock.scenario.next('createUpload'));
      if (behavior === 'pend') return pendUntilAborted(signal);
      if (behavior === 'fail') {
        await sleep(mock.latency(MOCK_TIMING.requestMs), signal);
        throw new ApiFailure(createUpload.error.error);
      }
      const total = params.file.size;
      const steps = Math.max(MOCK_UPLOAD_TIMING.minSteps, Math.ceil(total / MOCK_UPLOAD_TIMING.chunkSizeBytes));
      const stepMs = MOCK_UPLOAD_TIMING.chunkMs * (behavior === 'slow' ? MOCK_TIMING.slowTokenFactor : 1);
      for (let step = 1; step <= steps; step += 1) {
        await sleep(mock.latency(stepMs), signal);
        ctx.onProgress({
          uploadId: params.uploadId,
          loadedBytes: Math.round((total * step) / steps),
          totalBytes: total,
        });
      }
      const attachment: Attachment = {
        ...completeUpload.success,
        id: mock.newId(),
        name: params.name,
        mimeType: params.mimeType,
        sizeBytes: total,
        createdAt: mock.iso(),
        // A video gets captions, as a server with speech to text would make them (src/mocks/video.mock.ts).
        ...(params.mimeType.startsWith(VIDEO_PREFIX) ? { hasCaptions: true } : {}),
      };
      register(attachment);
      return { kind: 'completed', attachment } as const;
    });
  } catch (error) {
    if (ctx.signal.aborted) return { kind: 'cancelled' };
    if (error instanceof ApiFailure) return { kind: 'error', error: error.body };
    throw error;
  }
}
