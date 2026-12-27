/**
 * Image generation and editing (the Images tab, and `image_generation` parts in assistant replies, capability
 * `media.imageGeneration`; editing: `media.imageEditing`). A generation answers once its pictures exist (a provider
 * that streams progress would add a stream endpoint; docs/recipes/connect-media-backends.md). Pictures are served by
 * the API itself (`getImageContent`), never fetched from a provider's URL in the webview.
 */
import type { CursorPage, Id, IsoTimestamp, PageQuery } from './common.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';

/** The shape asked for: square 1:1, landscape 4:3, portrait 3:4, wide 16:9. */
export type ImageAspect = 'square' | 'landscape' | 'portrait' | 'wide';

/** How a generation came about. */
export type ImageOperation = 'generate' | 'regenerate' | 'upscale' | 'inpaint' | 'outpaint' | 'crop';

/** Which way an outpaint extends the picture (`all`: every side). */
export type OutpaintDirection = 'all' | 'left' | 'right' | 'up' | 'down';

/** The edits `editImage` performs on one picture. */
export type ImageEditOperation = Extract<ImageOperation, 'upscale' | 'inpaint' | 'outpaint' | 'crop'>;

/** One picture. Its bytes: `getImageContent(id)` (PNG, WebP or JPEG). */
export interface GeneratedImage {
  readonly id: Id;
  readonly generationId: Id;
  /** Data: the prompt it answered (its alt text). */
  readonly prompt: string;
  readonly operation: ImageOperation;
  /** In pixels. */
  readonly width: number;
  readonly height: number;
  readonly createdAt: IsoTimestamp;
}

/**
 * One generation: a prompt (or an edit) and the pictures it produced. `derivedIds` are the generations made from its
 * pictures since (upscales, edits, regenerations), oldest first: a reply's card shows them under it.
 */
export interface ImageGeneration {
  readonly id: Id;
  /** Data: the prompt (an edit's own prompt, else its source's). */
  readonly prompt: string;
  readonly operation: ImageOperation;
  readonly aspect: ImageAspect;
  readonly images: readonly GeneratedImage[];
  /** The picture the user chose to act on, or null. */
  readonly selectedImageId: Id | null;
  /** Edits and upscales: the picture it started from. */
  readonly sourceImageId: Id | null;
  /** Regenerations: the generation it was made again from. */
  readonly sourceGenerationId: Id | null;
  readonly derivedIds: readonly Id[];
  /** Made in a conversation (an assistant reply), when it was. */
  readonly conversationId?: Id;
  readonly createdAt: IsoTimestamp;
}

/** Make pictures from a prompt. `count`: 1–4. */
export interface GenerateImagesRequest {
  readonly prompt: string;
  readonly count: number;
  readonly aspect: ImageAspect;
  /** Make again from this generation (Regenerate): it is recorded on it (`derivedIds`). */
  readonly sourceGenerationId?: Id;
}

/** Change one picture. */
export interface EditImageRequest {
  readonly operation: ImageEditOperation;
  /** Inpaint and outpaint: what to paint (the source's prompt when absent). */
  readonly prompt?: string;
  /** Inpaint: the mask, uploaded first (`ApiClient.upload`): a PNG the picture's size, white where to repaint. */
  readonly maskAttachmentId?: Id;
  /** Outpaint: which way to extend. */
  readonly direction?: OutpaintDirection;
  /** Crop: the shape to cut, centred. */
  readonly aspect?: ImageAspect;
}

/** Choose the picture to act on (null: none). */
export interface SelectImageRequest {
  readonly selectedImageId: Id | null;
}

/** What `deleteImage` answers: the generation the picture belonged to, as it is now. */
export interface DeleteImageResult {
  readonly imageId: Id;
  readonly generation: ImageGeneration;
}

// @gen:types

export const imagesApi = defineApi({
  endpoints: {
    /** The generations, newest page first (ascending within a page, like every collection). */
    listImageGenerations: endpoint
      .get('/v1/images/generations')
      .query<PageQuery>()
      .returns<CursorPage<ImageGeneration>>(),
    /** Every picture (the gallery), newest page first. */
    listImages: endpoint.get('/v1/images').query<PageQuery>().returns<CursorPage<GeneratedImage>>(),
    getImageGeneration: endpoint.get('/v1/images/generations/:generationId').returns<ImageGeneration>(),
    generateImages: endpoint.post('/v1/images/generations').body<GenerateImagesRequest>().returns<ImageGeneration>(),
    /** Answers the generation as it is now (its `selectedImageId`). */
    selectImage: endpoint
      .patch('/v1/images/generations/:generationId')
      .body<SelectImageRequest>()
      .returns<ImageGeneration>(),
    /** Answers the NEW generation the edit made (recorded on the source's generation, `derivedIds`). */
    editImage: endpoint.post('/v1/images/:imageId/edits').body<EditImageRequest>().returns<ImageGeneration>(),
    deleteImage: endpoint.delete('/v1/images/:imageId').returns<DeleteImageResult>(),
    /** A picture's bytes (a Blob on the client, never JSON): shown from a blob: URL. */
    getImageContent: endpoint.get('/v1/images/:imageId/content').returns<Blob>(),
    // @gen:endpoints
  },
  client: ({ request }) => ({
    listImageGenerations: (query: PageQuery, options?: RequestOptions) =>
      request('listImageGenerations', { query }, options),
    listImages: (query: PageQuery, options?: RequestOptions) => request('listImages', { query }, options),
    getImageGeneration: (generationId: Id, options?: RequestOptions) =>
      request('getImageGeneration', { path: { generationId } }, options),
    generateImages: (body: GenerateImagesRequest, options?: RequestOptions) =>
      request('generateImages', { body }, options),
    selectImage: (generationId: Id, body: SelectImageRequest, options?: RequestOptions) =>
      request('selectImage', { path: { generationId }, body }, options),
    editImage: (imageId: Id, body: EditImageRequest, options?: RequestOptions) =>
      request('editImage', { path: { imageId }, body }, options),
    deleteImage: (imageId: Id, options?: RequestOptions) => request('deleteImage', { path: { imageId } }, options),
    getImageContent: (imageId: Id, options?: RequestOptions) =>
      request('getImageContent', { path: { imageId } }, options),
    // @gen:client
  }),
});
