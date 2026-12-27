/**
 * One image generation, connected (the chat's `image_generation` parts and the Images tab's history share it): the
 * generation through StateView (its four states), its pictures as blob: URLs (`getImageContent`), and the library's
 * ImageGenerationCard with ImageVariations and an ActionBar built from what is possible now:
 *  - Upscale and Edit act on the chosen picture (Edit only with `editing`, capability `media.imageEditing`, and it
 *    opens the ImageEditorDialog); Regenerate makes new pictures from the same prompt; Download, where the platform
 *    can save files.
 * What was made from it since (`derivedIds`) follows under it as cards of their own (one level: a derived card does
 * not list its own), so a reply keeps its whole history in place.
 */
import { useQuery } from '@tanstack/react-query';
import { lazy, Suspense, useMemo, useState } from 'react';
import { CAPABILITIES } from '../../../config/capabilities.ts';
import type { Id, ImageGeneration } from '../../api/contract/index.ts';
import { t } from '../../copy/index.ts';
import {
  ImageGenerationCard,
  ImageVariations,
  Stack,
  StateView,
  Text,
  type ActionSpec,
  type ImageVariation,
} from '@cuckcode/ui';
import { useBlobUrls } from '../media/blob-urls.ts';
import { useServices } from '../services.ts';
import { formatCount, pluralForm } from '../shell/format.ts';
import { toAsyncState } from '../shell/async-state.ts';
import { IMAGES_KEYS, imageGenerationQuery } from './queries.ts';
import { useImageActions } from './use-image-actions.ts';

/** The editor loads the first time it opens (its mask canvas and tools are not in the card's chunk). */
const ImageEditorDialog = lazy(() =>
  import('./ImageEditorDialog.tsx').then((module) => ({ default: module.ImageEditorDialog })),
);

export interface GenerationCardProps {
  readonly generationId: Id;
  /** The generation as already loaded (a list page): shown at once, then kept fresh. */
  readonly initial?: ImageGeneration;
  /** The prompt's heading level (3 inside a reply). */
  readonly headingLevel?: 2 | 3 | 4;
  /** Lists what was made from it under it (false for those cards themselves). */
  readonly showDerived?: boolean;
  /** Test seam: the editor (default: the `media.imageEditing` switch). */
  readonly editing?: boolean;
}

const hasNoImages = (generation: ImageGeneration): boolean => generation.images.length === 0;

export function GenerationCard({
  generationId,
  initial,
  headingLevel = 3,
  showDerived = true,
  editing = CAPABILITIES.media.imageEditing,
}: GenerationCardProps) {
  const { api } = useServices();
  const query = useQuery({
    ...imageGenerationQuery(api, generationId),
    ...(initial === undefined ? {} : { initialData: initial }),
  });
  const state = toAsyncState({ status: query.status, data: query.data, error: query.error }, () => {
    void query.refetch();
  });
  return (
    <StateView
      state={state}
      label={t('media.generation.loading')}
      isEmpty={hasNoImages}
      empty={{
        icon: 'image',
        title: t('media.generation.empty.title'),
        description: t('media.generation.empty.description'),
      }}
      errorTitle={t('media.generation.failed')}
    >
      {(generation) => (
        <Generation generation={generation} headingLevel={headingLevel} showDerived={showDerived} editing={editing} />
      )}
    </StateView>
  );
}

function Generation({
  generation,
  headingLevel,
  showDerived,
  editing,
}: {
  readonly generation: ImageGeneration;
  readonly headingLevel: 2 | 3 | 4;
  readonly showDerived: boolean;
  readonly editing: boolean;
}) {
  const { api, platform, queryClient } = useServices();
  const actions = useImageActions();
  const [editorOpen, setEditorOpen] = useState(false);
  // Mounted from its first opening on, so closing animates and returns focus like any dialog.
  const [editorUsed, setEditorUsed] = useState(false);
  const ids = useMemo(() => generation.images.map((image) => image.id), [generation.images]);
  const urls = useBlobUrls(IMAGES_KEYS.content, ids, (id, options) => api.getImageContent(id, options));
  const pendingSelect = actions.select.isPending ? actions.select.variables.imageId : undefined;
  const selectedId = pendingSelect === undefined ? generation.selectedImageId : pendingSelect;
  const chosen = generation.images.find((image) => image.id === selectedId) ?? null;
  const chosenUrl = chosen === null ? undefined : urls.get(chosen.id);
  const busy = actions.edit.isPending || actions.generate.isPending;

  const images: ImageVariation[] = generation.images.map((image) => ({
    id: image.id,
    src: urls.get(image.id) ?? null,
    alt: image.prompt,
    width: image.width,
    height: image.height,
  }));

  const list: ActionSpec[] = [
    {
      id: 'upscale',
      label:
        actions.edit.isPending && actions.edit.variables.request.operation === 'upscale'
          ? t('media.generation.working.upscale')
          : t('media.generation.upscale'),
      icon: 'upscale',
      disabled: chosen === null || busy,
      loading: actions.edit.isPending && actions.edit.variables.request.operation === 'upscale',
      onSelect: () => {
        if (chosen !== null) {
          actions.edit.mutate({
            generationId: generation.id,
            imageId: chosen.id,
            request: { operation: 'upscale' },
            mask: null,
          });
        }
      },
    },
    ...(editing
      ? [
          {
            id: 'edit',
            label: t('media.generation.edit'),
            icon: 'brush',
            disabled: chosen === null || chosenUrl === undefined || busy,
            onSelect: () => {
              setEditorUsed(true);
              setEditorOpen(true);
            },
          } satisfies ActionSpec,
        ]
      : []),
    {
      id: 'regenerate',
      label: actions.generate.isPending ? t('media.generation.working.regenerate') : t('media.generation.regenerate'),
      icon: 'regenerate',
      disabled: busy,
      loading: actions.generate.isPending,
      onSelect: () => {
        actions.generate.mutate({
          prompt: generation.prompt,
          count: Math.max(1, generation.images.length),
          aspect: generation.aspect,
          sourceGenerationId: generation.id,
        });
      },
    },
    ...(platform.saveFile === undefined
      ? []
      : [
          {
            id: 'download',
            label: t('media.generation.download'),
            icon: 'download',
            disabled: chosen === null || chosenUrl === undefined,
            onSelect: () => {
              const blob =
                chosen === null ? undefined : queryClient.getQueryData<Blob>([...IMAGES_KEYS.content, chosen.id]);
              if (chosen === null || blob === undefined || platform.saveFile === undefined) return;
              void platform.saveFile({
                name: t('media.generation.fileName', { id: chosen.id }),
                type: blob.type,
                data: blob,
              });
            },
          } satisfies ActionSpec,
        ]),
  ];

  const count = generation.images.length;
  return (
    <Stack gap="3">
      <ImageGenerationCard
        prompt={generation.prompt}
        kind={t(`media.generation.kind.${generation.operation}`)}
        meta={t('media.generation.meta', {
          count: t(`media.generation.count.${pluralForm(count)}`, { count: formatCount(count) }),
          aspect: t(`media.generation.aspect.${generation.aspect}`),
        })}
        headingLevel={headingLevel}
        actions={list}
        actionsLabel={t('media.generation.actions')}
      >
        <ImageVariations
          label={t('media.generation.variations', { prompt: generation.prompt })}
          images={images}
          selectedId={selectedId}
          onSelect={(imageId) => {
            actions.select.mutate({ generationId: generation.id, imageId });
          }}
        />
      </ImageGenerationCard>
      {showDerived && generation.derivedIds.length > 0 ? (
        <Stack gap="2">
          <Text size="sm" tone="muted">
            {t('media.generation.derived')}
          </Text>
          {generation.derivedIds.map((id) => (
            <GenerationCard
              key={id}
              generationId={id}
              headingLevel={headingLevel}
              showDerived={false}
              editing={editing}
            />
          ))}
        </Stack>
      ) : null}
      {editing && editorUsed && chosen !== null && chosenUrl !== undefined ? (
        <Suspense fallback={null}>
          <ImageEditorDialog
            open={editorOpen}
            onOpenChange={setEditorOpen}
            image={chosen}
            src={chosenUrl}
            pending={actions.edit.isPending}
            onApply={(request, mask) => {
              actions.edit.mutate(
                { generationId: generation.id, imageId: chosen.id, request, mask },
                {
                  onSuccess: () => {
                    setEditorOpen(false);
                  },
                },
              );
            }}
          />
        </Suspense>
      ) : null}
    </Stack>
  );
}
