/**
 * What can be done with generated pictures, as mutations that write the server's answer into the cache (never a
 * guess): generate (or regenerate), choose a picture, edit one (an inpaint uploads its mask first), delete one. A
 * new generation also refreshes the lists and the generation it came from (its `derivedIds` grew). A failure shows a
 * toast with the error's catalog text; a finished action is announced.
 */
import { useMutation, type QueryClient } from '@tanstack/react-query';
import type { EditImageRequest, GenerateImagesRequest, Id, ImageGeneration } from '../../api/contract/index.ts';
import { ApiRequestError, type ApiClient } from '../../api/index.ts';
import { t, type CopyText } from '../../copy/index.ts';
import { useAnnounce, useToast } from '@cuckcode/ui';
import { useServices } from '../services.ts';
import { toApiErrorBody } from '../shell/async-state.ts';
import { IMAGES_KEYS, IMAGES_MUTATIONS } from './queries.ts';

/** An edit, with the inpaint's mask (a PNG) when it has one. */
export interface ImageEdit {
  /** The generation the picture belongs to (it lists the new one). */
  readonly generationId: Id;
  readonly imageId: Id;
  readonly request: EditImageRequest;
  readonly mask: Blob | null;
}

const MASK_FILE = { name: 'mask.png', mimeType: 'image/png' } as const;

/** Uploads the mask, then answers its attachment id (rejects with the upload's error). */
async function uploadMask(api: ApiClient, mask: Blob): Promise<Id> {
  const outcome = await api.upload(mask, MASK_FILE).done;
  if (outcome.kind === 'completed') return outcome.attachment.id;
  if (outcome.kind === 'error') throw new ApiRequestError(outcome.error);
  throw new Error('mask upload cancelled');
}

/** Puts a generation the server answered into the cache, and refreshes what lists or contains it. */
function remember(client: QueryClient, generation: ImageGeneration, parentId: Id | null): void {
  client.setQueryData(IMAGES_KEYS.generation(generation.id), generation);
  if (parentId !== null) void client.invalidateQueries({ queryKey: IMAGES_KEYS.generation(parentId) });
  void client.invalidateQueries({ queryKey: IMAGES_KEYS.generations });
  void client.invalidateQueries({ queryKey: IMAGES_KEYS.gallery });
}

export function useImageActions() {
  const { api } = useServices();
  const toast = useToast();
  const announce = useAnnounce();
  const failed = (error: unknown): void => {
    toast.show({
      title: t('media.generation.actionFailed'),
      description: t(`errors.code.${toApiErrorBody(error).code}`),
      tone: 'danger',
    });
  };
  const done = (message: CopyText) => (): void => {
    announce(message);
  };

  const generate = useMutation({
    mutationKey: IMAGES_MUTATIONS.generate,
    mutationFn: (request: GenerateImagesRequest) => api.generateImages(request),
    onSuccess: (generation, request, _context, { client }) => {
      remember(client, generation, request.sourceGenerationId ?? null);
      done(t('media.generation.done.regenerate'))();
    },
    onError: failed,
  });

  const select = useMutation({
    mutationKey: IMAGES_MUTATIONS.select,
    mutationFn: ({ generationId, imageId }: { readonly generationId: Id; readonly imageId: Id | null }) =>
      api.selectImage(generationId, { selectedImageId: imageId }),
    onSuccess: (generation, _variables, _context, { client }) => {
      client.setQueryData(IMAGES_KEYS.generation(generation.id), generation);
    },
    onError: failed,
  });

  const edit = useMutation({
    mutationKey: IMAGES_MUTATIONS.edit,
    mutationFn: async ({ imageId, request, mask }: ImageEdit) => {
      const body = mask === null ? request : { ...request, maskAttachmentId: await uploadMask(api, mask) };
      return api.editImage(imageId, body);
    },
    onSuccess: (generation, { generationId, request }, _context, { client }) => {
      remember(client, generation, generationId);
      done(request.operation === 'upscale' ? t('media.generation.done.upscale') : t('media.generation.done.edit'))();
    },
    onError: failed,
  });

  const remove = useMutation({
    mutationKey: IMAGES_MUTATIONS.remove,
    mutationFn: (imageId: Id) => api.deleteImage(imageId),
    onSuccess: ({ generation }, _imageId, _context, { client }) => {
      remember(client, generation, null);
    },
    onError: failed,
  });

  return { generate, select, edit, remove };
}
