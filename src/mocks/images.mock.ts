/**
 * Stub data for image generation (the Images tab and `image_generation` parts in replies): ALL of its mock data
 * lives here, keyed by endpoint id (the `?mock=` grammar picks a variant). Timestamps are fixed relative to
 * MOCK_EPOCH_MS, so every run is reproducible. The pictures themselves are painted from each image's id
 * (./pictures.ts): no image files ship.
 */
import type {
  CursorPage,
  DeleteImageResult,
  GeneratedImage,
  ImageAspect,
  ImageGeneration,
} from '../api/contract/index.ts';
import { MOCK_EPOCH_MS, partReplyStream } from './chat.mock.ts';
import { apiError } from './errors.ts';
import { wholePage, type SortKey } from './paginate.ts';
import type { MockMutationVariants, MockVariants } from './types.ts';

const MINUTE_MS = 60_000;
const at = (minutesAgo: number): string => new Date(MOCK_EPOCH_MS - minutesAgo * MINUTE_MS).toISOString();

/** The pixel size a generation of each shape has (an upscale doubles it). */
export const IMAGE_SIZES: Readonly<Record<ImageAspect, { readonly width: number; readonly height: number }>> = {
  square: { width: 256, height: 256 },
  landscape: { width: 256, height: 192 },
  portrait: { width: 192, height: 256 },
  wide: { width: 256, height: 144 },
};

/** Width over height of each shape (a crop cuts the largest centred rectangle of it). */
export const IMAGE_RATIOS: Readonly<Record<ImageAspect, number>> = {
  square: 1,
  landscape: 4 / 3,
  portrait: 3 / 4,
  wide: 16 / 9,
};

/** How much an outpaint adds, as a share of the side it extends (all sides: half of it on each). */
export const OUTPAINT_GROWTH = 0.5;

/** Simulated generation time per picture, before `latencyScale`. */
export const IMAGE_TIMING = { perImageMs: 450 } as const;

/** Ids the mock gives new records (with a counter). */
export const IMAGE_ID_PREFIX = { generation: 'gen-', image: 'img-' } as const;

function generation(
  id: string,
  prompt: string,
  aspect: ImageAspect,
  count: number,
  minutesAgo: number,
  selected: number | null,
): ImageGeneration {
  const createdAt = at(minutesAgo);
  const images: GeneratedImage[] = Array.from({ length: count }, (_, index) => ({
    id: `${id}-img-${String(index + 1)}`,
    generationId: id,
    prompt,
    operation: 'generate',
    ...IMAGE_SIZES[aspect],
    createdAt,
  }));
  return {
    id,
    prompt,
    operation: 'generate',
    aspect,
    images,
    selectedImageId: selected === null ? null : (images[selected]?.id ?? null),
    sourceImageId: null,
    sourceGenerationId: null,
    derivedIds: [],
    createdAt,
  };
}

/** The seeded generations, oldest first. */
export const SEED_GENERATIONS: readonly ImageGeneration[] = [
  generation('gen-paper-boats', 'Paper boats on a still pond, soft watercolour', 'landscape', 4, 3 * 24 * 60, 2),
  generation(
    'gen-reading-nook',
    'A quiet reading nook with plants and warm morning light',
    'portrait',
    2,
    26 * 60,
    null,
  ),
  generation('gen-lighthouse', 'A lighthouse at dawn over a calm sea, pastel light', 'square', 4, 50, 0),
];

/** A prompt the mock answers with a refusal (a provider's safety filter), to show the failed state. */
export const IMAGE_REFUSAL = /\b(refuse|forbidden)\b/i;

export const generationKey = (item: ImageGeneration): SortKey => [item.createdAt, item.id];
export const imageKey = (item: GeneratedImage): SortKey => [item.createdAt, item.id];

/** What a reply that makes pictures says, and which sends get one (src/api/worker/mock/images-reply.ts). */
export const IMAGE_REPLY = {
  ask: /\b(draw|paint|picture|image|illustrat\w*|sketch)\b/i,
  text: 'Here are four takes on it. Choose one to upscale or edit, or ask me to try again.',
  /** Stands for the generation until the reply's part plays (bound to the real one then). */
  templateGenerationId: 'gen-template',
  count: 4,
  aspect: 'square',
} as const satisfies { readonly aspect: ImageAspect } & Record<string, unknown>;

/** Errors the image endpoints answer for bad requests. */
export const IMAGE_ERRORS = {
  generationNotFound: apiError('not_found', 'Image generation not found.', 'mock-req-not-found-generation', false),
  imageNotFound: apiError('not_found', 'Picture not found.', 'mock-req-not-found-image', false),
  refused: apiError(
    'validation',
    'This prompt can’t be drawn. Try describing it differently.',
    'mock-req-image-refused',
    false,
  ),
} as const;

/** A send asking for a picture gets this reply: its text, then the generation (bound when it plays). */
export const imageReplyStream = partReplyStream(IMAGE_REPLY.text, {
  type: 'image_generation',
  generationId: IMAGE_REPLY.templateGenerationId,
  prompt: '',
});

const unavailable = (requestId: string) =>
  apiError('unavailable', 'Image generation is temporarily unavailable.', requestId, true);

export function createImagesMocks() {
  const generations = SEED_GENERATIONS;
  const images = generations.flatMap((item) => item.images);
  const latest = generations.at(-1) ?? SEED_GENERATIONS[0];
  if (latest === undefined) throw new Error('no seed generation');
  return {
    listImageGenerations: {
      populated: wholePage(generations),
      empty: wholePage<ImageGeneration>([]),
      error: unavailable('mock-req-list-image-generations'),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<CursorPage<ImageGeneration>>,
    listImages: {
      populated: wholePage(images),
      empty: wholePage<GeneratedImage>([]),
      error: unavailable('mock-req-list-images'),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<CursorPage<GeneratedImage>>,
    getImageGeneration: {
      populated: latest,
      empty: { ...latest, images: [] },
      error: unavailable('mock-req-get-image-generation'),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<ImageGeneration>,
    generateImages: {
      success: latest,
      error: apiError(
        'validation',
        'This prompt can’t be drawn. Try describing it differently.',
        'mock-req-generate-images',
        false,
      ),
    } satisfies MockMutationVariants<ImageGeneration>,
    selectImage: {
      success: latest,
      error: apiError('server', 'Could not choose the picture.', 'mock-req-select-image', true),
    } satisfies MockMutationVariants<ImageGeneration>,
    editImage: {
      success: latest,
      error: apiError('server', 'Could not edit the picture.', 'mock-req-edit-image', true),
    } satisfies MockMutationVariants<ImageGeneration>,
    deleteImage: {
      success: { imageId: latest.images[0]?.id ?? latest.id, generation: latest },
      error: apiError('server', 'Could not delete the picture.', 'mock-req-delete-image', true),
    } satisfies MockMutationVariants<DeleteImageResult>,
    getImageContent: {
      // The picture is painted from its id when served; the variants carry its type only.
      populated: { mimeType: 'image/png' },
      empty: { mimeType: 'image/png' },
      error: unavailable('mock-req-get-image-content'),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<{ readonly mimeType: 'image/png' }>,
    // @gen:mock-variants
  };
}
