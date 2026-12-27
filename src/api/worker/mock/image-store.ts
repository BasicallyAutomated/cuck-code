/**
 * The mock's image generations and their pictures (shared by the images endpoints and the chat's image replies):
 * records in memory, pixels painted from each picture's seed (src/mocks/pictures.ts) and edited the way a provider
 * would (an upscale doubles the size, an inpaint repaints the masked pixels from a new seed, an outpaint adds new
 * borders around the old picture, a crop cuts a centred shape). PNG bytes are encoded once per picture.
 */
import type {
  DeleteImageResult,
  EditImageRequest,
  GeneratedImage,
  GenerateImagesRequest,
  Id,
  ImageGeneration,
  ImageOperation,
} from '../../contract/index.ts';
import {
  centreMask,
  cropPicture,
  encodePng,
  paintPicture,
  placePicture,
  repaintPicture,
  seedOf,
  upscalePicture,
  type Picture,
} from '../../../mocks/pictures.ts';
import { IMAGE_ID_PREFIX, IMAGE_RATIOS, IMAGE_SIZES, OUTPAINT_GROWTH } from '../../../mocks/images.mock.ts';

const TYPE = { png: 'image/png' } as const;

/** Who the store asks for the time and new ids (the backend's clock, so tests stay deterministic). */
export interface ImageStoreClock {
  iso(): string;
}

export class ImageStore {
  readonly #generations = new Map<Id, ImageGeneration>();
  readonly #images = new Map<Id, GeneratedImage>();
  readonly #pictures = new Map<Id, Picture>();
  readonly #png = new Map<Id, Blob>();
  readonly #clock: ImageStoreClock;
  #counter = 0;

  constructor(seed: readonly ImageGeneration[], clock: ImageStoreClock) {
    this.#clock = clock;
    for (const generation of seed) this.#put(generation);
  }

  /** Oldest first (the collection order). */
  generations(): readonly ImageGeneration[] {
    return [...this.#generations.values()].toSorted((a, b) =>
      a.createdAt === b.createdAt ? a.id.localeCompare(b.id) : a.createdAt.localeCompare(b.createdAt),
    );
  }

  /** Every picture, oldest first. */
  images(): readonly GeneratedImage[] {
    return this.generations().flatMap((generation) => generation.images);
  }

  generation(id: Id): ImageGeneration | undefined {
    return this.#generations.get(id);
  }

  image(id: Id): GeneratedImage | undefined {
    return this.#images.get(id);
  }

  /** A picture's PNG (painted from its id the first time it is asked for). */
  png(imageId: Id): Blob | undefined {
    const cached = this.#png.get(imageId);
    if (cached !== undefined) return cached;
    const picture = this.#picture(imageId);
    if (picture === undefined) return undefined;
    const blob = new Blob([encodePng(picture)], { type: TYPE.png });
    this.#png.set(imageId, blob);
    return blob;
  }

  generate(request: GenerateImagesRequest, conversationId?: Id): ImageGeneration {
    const source =
      request.sourceGenerationId === undefined ? undefined : this.#generations.get(request.sourceGenerationId);
    const operation: ImageOperation = source === undefined ? 'generate' : 'regenerate';
    const id = this.#newId(IMAGE_ID_PREFIX.generation);
    const size = IMAGE_SIZES[request.aspect];
    const createdAt = this.#clock.iso();
    const images = Array.from({ length: Math.min(4, Math.max(1, request.count)) }, (_, index) => {
      const image: GeneratedImage = {
        id: this.#newId(IMAGE_ID_PREFIX.image),
        generationId: id,
        prompt: request.prompt,
        operation,
        ...size,
        createdAt,
      };
      this.#pictures.set(
        image.id,
        paintPicture(seedOf(`${request.prompt}#${id}#${String(index)}`), size.width, size.height),
      );
      return image;
    });
    const generation: ImageGeneration = {
      id,
      prompt: request.prompt,
      operation,
      aspect: request.aspect,
      images,
      selectedImageId: null,
      sourceImageId: null,
      sourceGenerationId: source?.id ?? null,
      derivedIds: [],
      ...(conversationId === undefined ? {} : { conversationId }),
      createdAt,
    };
    this.#put(generation);
    if (source !== undefined) this.#derive(source.id, id);
    return generation;
  }

  /**
   * Edits one picture into a new generation of one picture. `mask` (one byte per pixel of the source, non-zero:
   * repaint) is what the inpaint's uploaded mask marked; without one the middle third is repainted.
   */
  edit(imageId: Id, request: EditImageRequest, mask: Uint8Array | null): ImageGeneration | undefined {
    const image = this.#images.get(imageId);
    const source = this.#picture(imageId);
    const parent = image === undefined ? undefined : this.#generations.get(image.generationId);
    if (image === undefined || source === undefined || parent === undefined) return undefined;
    const prompt = request.prompt !== undefined && request.prompt.trim() !== '' ? request.prompt : image.prompt;
    const id = this.#newId(IMAGE_ID_PREFIX.generation);
    const picture = this.#apply(source, request, prompt, id, mask);
    const createdAt = this.#clock.iso();
    const edited: GeneratedImage = {
      id: this.#newId(IMAGE_ID_PREFIX.image),
      generationId: id,
      prompt,
      operation: request.operation,
      width: picture.width,
      height: picture.height,
      createdAt,
    };
    this.#pictures.set(edited.id, picture);
    const generation: ImageGeneration = {
      id,
      prompt,
      operation: request.operation,
      aspect: request.operation === 'crop' ? (request.aspect ?? parent.aspect) : parent.aspect,
      images: [edited],
      selectedImageId: edited.id,
      sourceImageId: imageId,
      sourceGenerationId: null,
      derivedIds: [],
      ...(parent.conversationId === undefined ? {} : { conversationId: parent.conversationId }),
      createdAt,
    };
    this.#put(generation);
    this.#derive(parent.id, id);
    return generation;
  }

  select(generationId: Id, imageId: Id | null): ImageGeneration | undefined {
    const generation = this.#generations.get(generationId);
    if (generation === undefined) return undefined;
    if (imageId !== null && !generation.images.some((image) => image.id === imageId)) return undefined;
    const next = { ...generation, selectedImageId: imageId };
    this.#generations.set(generationId, next);
    return next;
  }

  delete(imageId: Id): DeleteImageResult | undefined {
    const image = this.#images.get(imageId);
    const generation = image === undefined ? undefined : this.#generations.get(image.generationId);
    if (image === undefined || generation === undefined) return undefined;
    this.#images.delete(imageId);
    this.#pictures.delete(imageId);
    this.#png.delete(imageId);
    const next: ImageGeneration = {
      ...generation,
      images: generation.images.filter((candidate) => candidate.id !== imageId),
      selectedImageId: generation.selectedImageId === imageId ? null : generation.selectedImageId,
    };
    this.#generations.set(generation.id, next);
    return { imageId, generation: next };
  }

  #apply(source: Picture, request: EditImageRequest, prompt: string, id: Id, mask: Uint8Array | null): Picture {
    const seed = seedOf(`${prompt}#${id}`);
    switch (request.operation) {
      case 'upscale':
        return upscalePicture(source);
      case 'inpaint': {
        const fill = paintPicture(seed, source.width, source.height);
        const marks =
          mask !== null && mask.length === source.width * source.height
            ? mask
            : centreMask(source.width, source.height);
        return repaintPicture(source, fill, marks);
      }
      case 'outpaint': {
        const direction = request.direction ?? 'all';
        const growX = direction === 'left' || direction === 'right' || direction === 'all';
        const growY = direction === 'up' || direction === 'down' || direction === 'all';
        const width = Math.round(source.width * (growX ? 1 + OUTPAINT_GROWTH : 1));
        const height = Math.round(source.height * (growY ? 1 + OUTPAINT_GROWTH : 1));
        const left =
          direction === 'left'
            ? width - source.width
            : direction === 'all'
              ? Math.round((width - source.width) / 2)
              : 0;
        const top =
          direction === 'up'
            ? height - source.height
            : direction === 'all'
              ? Math.round((height - source.height) / 2)
              : 0;
        return placePicture(paintPicture(seed, width, height), source, left, top);
      }
      case 'crop': {
        const ratio = IMAGE_RATIOS[request.aspect ?? 'square'];
        const current = source.width / source.height;
        const width = ratio >= current ? source.width : Math.round(source.height * ratio);
        const height = ratio >= current ? Math.round(source.width / ratio) : source.height;
        return cropPicture(
          source,
          Math.floor((source.width - width) / 2),
          Math.floor((source.height - height) / 2),
          width,
          height,
        );
      }
    }
  }

  #picture(imageId: Id): Picture | undefined {
    const cached = this.#pictures.get(imageId);
    if (cached !== undefined) return cached;
    const image = this.#images.get(imageId);
    if (image === undefined) return undefined;
    const picture = paintPicture(seedOf(image.id), image.width, image.height);
    this.#pictures.set(imageId, picture);
    return picture;
  }

  #put(generation: ImageGeneration): void {
    this.#generations.set(generation.id, generation);
    for (const image of generation.images) this.#images.set(image.id, image);
  }

  #derive(parentId: Id, childId: Id): void {
    const parent = this.#generations.get(parentId);
    if (parent !== undefined)
      this.#generations.set(parentId, { ...parent, derivedIds: [...parent.derivedIds, childId] });
  }

  #newId(prefix: string): Id {
    this.#counter += 1;
    return `${prefix}${String(this.#counter).padStart(4, '0')}`;
  }
}
