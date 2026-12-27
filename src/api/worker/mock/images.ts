/**
 * Images' mock fragment: the generations and pictures live in the backend's ImageStore (./image-store.ts, shared
 * with the chat's image replies); a generation takes a moment per picture; an inpaint reads the uploaded mask where
 * the worker can decode a PNG (OffscreenCanvas), else repaints the middle. A prompt the mock refuses
 * (IMAGE_REFUSAL) fails like a provider's safety filter.
 */
import type { ApiError, Id, imagesApi } from '../../contract/index.ts';
import { ApiFailure } from '../../errors.ts';
import {
  IMAGE_ERRORS,
  IMAGE_REFUSAL,
  IMAGE_TIMING,
  generationKey,
  imageKey,
  createImagesMocks,
  SEED_GENERATIONS,
} from '../../../mocks/images.mock.ts';
import { arraySequence } from '../../../mocks/paginate.ts';
import { logParamsOf } from '../backend.ts';
import { sleep } from '../delay.ts';
import type { MockFeature, MockFragment } from './context.ts';
import { ImageStore } from './image-store.ts';

/** Reads an uploaded mask PNG into one byte per pixel (non-zero: repaint), or null where the engine cannot. */
async function readMask(blob: Blob | undefined, width: number, height: number): Promise<Uint8Array | null> {
  if (blob === undefined || typeof createImageBitmap !== 'function' || typeof OffscreenCanvas !== 'function') {
    return null;
  }
  try {
    const bitmap = await createImageBitmap(blob);
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext('2d');
    if (context === null) return null;
    context.drawImage(bitmap, 0, 0, width, height);
    const { data } = context.getImageData(0, 0, width, height);
    const mask = new Uint8Array(width * height);
    for (let index = 0; index < mask.length; index += 1) mask[index] = (data[index * 4 + 3] ?? 0) > 0 ? 1 : 0;
    return mask;
  } catch {
    return null;
  }
}

export const createImagesMock: MockFeature<typeof imagesApi> = (mock) => {
  const { images: store } = mock;
  const variants = mock.data.endpoints;
  const missing = (error: ApiError): never => {
    throw new ApiFailure(error.error);
  };
  const generationOf = (id: Id) => store.generation(id) ?? missing(IMAGE_ERRORS.generationNotFound);

  return {
    listImageGenerations: (params, ctx) =>
      mock.query('listImageGenerations', undefined, logParamsOf(params), ctx, variants.listImageGenerations, (mode) =>
        mode === 'empty'
          ? variants.listImageGenerations.empty
          : mock.page(arraySequence(store.generations(), generationKey), params.query),
      ),
    listImages: (params, ctx) =>
      mock.query('listImages', undefined, logParamsOf(params), ctx, variants.listImages, (mode) =>
        mode === 'empty' ? variants.listImages.empty : mock.page(arraySequence(store.images(), imageKey), params.query),
      ),
    getImageGeneration: ({ path }, ctx) =>
      mock.query('getImageGeneration', path.generationId, path, ctx, variants.getImageGeneration, (mode) => {
        const generation = generationOf(path.generationId);
        return mode === 'empty' ? { ...generation, images: [] } : generation;
      }),
    generateImages: async ({ body }, ctx) => {
      if (IMAGE_REFUSAL.test(body.prompt)) {
        return mock.mutation('generateImages', null, ctx, variants.generateImages, () => missing(IMAGE_ERRORS.refused));
      }
      const generation = await mock.mutation('generateImages', null, ctx, variants.generateImages, () =>
        store.generate(body),
      );
      await sleep(mock.latency(IMAGE_TIMING.perImageMs * generation.images.length), ctx.signal);
      return generation;
    },
    selectImage: ({ path, body }, ctx) =>
      mock.mutation(
        'selectImage',
        path,
        ctx,
        variants.selectImage,
        () => store.select(path.generationId, body.selectedImageId) ?? missing(IMAGE_ERRORS.generationNotFound),
      ),
    editImage: async ({ path, body }, ctx) => {
      const image = store.image(path.imageId);
      const mask =
        image !== undefined && body.operation === 'inpaint' && body.maskAttachmentId !== undefined
          ? await readMask(mock.uploadedImages.get(body.maskAttachmentId), image.width, image.height)
          : null;
      const generation = await mock.mutation(
        'editImage',
        path,
        ctx,
        variants.editImage,
        () => store.edit(path.imageId, body, mask) ?? missing(IMAGE_ERRORS.imageNotFound),
      );
      await sleep(mock.latency(IMAGE_TIMING.perImageMs), ctx.signal);
      return generation;
    },
    deleteImage: ({ path }, ctx) =>
      mock.mutation(
        'deleteImage',
        path,
        ctx,
        variants.deleteImage,
        () => store.delete(path.imageId) ?? missing(IMAGE_ERRORS.imageNotFound),
      ),
    getImageContent: ({ path }, ctx) =>
      mock.query(
        'getImageContent',
        path.imageId,
        path,
        ctx,
        variants.getImageContent,
        () => store.png(path.imageId) ?? missing(IMAGE_ERRORS.imageNotFound),
      ),
    // @gen:handlers
  };
};

/** Images's fragment for the mock backend's table (./fragments.ts): loaded on the first images request. */
export const imagesMockFragment: MockFragment<typeof imagesApi> = {
  data: createImagesMocks,
  provides: (mock) => ({
    images: new ImageStore(mock.scenario.seedsEmpty('listImageGenerations') ? [] : SEED_GENERATIONS, {
      iso: () => mock.iso(),
    }),
  }),
  handlers: createImagesMock,
};
