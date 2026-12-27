/**
 * Images over HTTP: the zod schemas HttpBackend validates the answers with (each infers its contract type). A
 * picture's bytes are accepted only as one of IMAGE_CONTENT_TYPES (raster: a blob: URL of SVG could carry script).
 */
import * as z from 'zod';
import type {
  ImageAspect,
  ImageEditOperation,
  ImageOperation,
  imagesApi,
  OutpaintDirection,
} from '../../contract/index.ts';
import { count, cursorPageSchema, exactPartial, id, timestamp } from '../schemas.ts';
import { typedBlobRoute } from './blob.ts';
import type { HttpRoutesFor } from './types.ts';

const ASPECTS = ['square', 'landscape', 'portrait', 'wide'] as const satisfies readonly ImageAspect[];
const OPERATIONS = [
  'generate',
  'regenerate',
  'upscale',
  'inpaint',
  'outpaint',
  'crop',
] as const satisfies readonly ImageOperation[];
const EDITS = ['upscale', 'inpaint', 'outpaint', 'crop'] as const satisfies readonly ImageEditOperation[];
const DIRECTIONS = ['all', 'left', 'right', 'up', 'down'] as const satisfies readonly OutpaintDirection[];

const DETAIL = { notPicture: 'expected a picture' } as const;

/** The picture types `getImageContent` may answer. */
export const IMAGE_CONTENT_TYPES = ['image/png', 'image/webp', 'image/jpeg'] as const;

export const generatedImageSchema = z
  .object({
    id,
    generationId: id,
    prompt: z.string(),
    operation: z.enum(OPERATIONS),
    width: count,
    height: count,
    createdAt: timestamp,
  })
  .readonly();

export const imageGenerationSchema = z
  .object({
    id,
    prompt: z.string(),
    operation: z.enum(OPERATIONS),
    aspect: z.enum(ASPECTS),
    images: z.array(generatedImageSchema).readonly(),
    selectedImageId: id.nullable(),
    sourceImageId: id.nullable(),
    sourceGenerationId: id.nullable(),
    derivedIds: z.array(id).readonly(),
    ...exactPartial({ conversationId: id }),
    createdAt: timestamp,
  })
  .readonly();

export const imageGenerationPageSchema = cursorPageSchema(imageGenerationSchema);
export const generatedImagePageSchema = cursorPageSchema(generatedImageSchema);

export const generateImagesRequestSchema = z
  .object({
    prompt: z.string().min(1),
    count: z.number().int().min(1).max(4),
    aspect: z.enum(ASPECTS),
    ...exactPartial({ sourceGenerationId: id }),
  })
  .readonly();

export const editImageRequestSchema = z
  .object({
    operation: z.enum(EDITS),
    ...exactPartial({
      prompt: z.string(),
      maskAttachmentId: id,
      direction: z.enum(DIRECTIONS),
      aspect: z.enum(ASPECTS),
    }),
  })
  .readonly();

export const selectImageRequestSchema = z.object({ selectedImageId: id.nullable() }).readonly();

export const deleteImageResultSchema = z.object({ imageId: id, generation: imageGenerationSchema }).readonly();

// @gen:schemas

export const imagesHttp = {
  listImageGenerations: imageGenerationPageSchema,
  listImages: generatedImagePageSchema,
  getImageGeneration: imageGenerationSchema,
  generateImages: imageGenerationSchema,
  selectImage: imageGenerationSchema,
  editImage: imageGenerationSchema,
  deleteImage: deleteImageResultSchema,
  getImageContent: typedBlobRoute('getImageContent', IMAGE_CONTENT_TYPES, DETAIL.notPicture),
  // @gen:http
} satisfies HttpRoutesFor<typeof imagesApi>;
