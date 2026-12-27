/**
 * One of the placed parts a chat on sessions draws itself (./placed-parts.ts says which, by their switches). Each card
 * loads in its own chunk the first time a reply carries one, so a plain chat never downloads it.
 */
import { lazy, Suspense } from 'react';
import { CAPABILITIES } from '../../../config/capabilities.ts';
import type { MessagePart } from '../../api/contract/index.ts';
import { useCopy } from '../../copy/index.ts';
import { ImageGenerationCard, ImageVariations } from '@cuckcode/ui';

/** The approval card with its live updates: its own chunk. */
const ReplyApproval = lazy(() => import('./ReplyApproval.tsx').then((module) => ({ default: module.ReplyApproval })));

/** The generation card (its pictures, actions and editor): its own chunk, shared with the Images tab. */
const GenerationCard = lazy(() =>
  import('../images/GenerationCard.tsx').then((module) => ({ default: module.GenerationCard })),
);

/** The pending card's picture count while the real card loads. */
const PLACEHOLDER_PICTURES = 4;

/** One of ./placed-parts.ts's kinds (`drawsSharedPart` said true); nothing for another kind. */
export function SharedPlacedPart({ part }: { readonly part: MessagePart }) {
  if (part.type === 'approval_request' && CAPABILITIES.approvals.inChat)
    return (
      <Suspense fallback={null}>
        <ReplyApproval request={part.approval} />
      </Suspense>
    );
  if (part.type === 'image_generation' && CAPABILITIES.media.imageGeneration)
    return (
      <Suspense fallback={<PendingPictures prompt={part.prompt} />}>
        <GenerationCard generationId={part.generationId} />
      </Suspense>
    );
  return null;
}

/** Holds the pictures' place (their prompt, empty frames) while the card's chunk loads. */
function PendingPictures({ prompt }: { readonly prompt: string }) {
  const t = useCopy();
  return (
    <ImageGenerationCard prompt={prompt} status="pending">
      <ImageVariations
        label={t('media.generation.loading')}
        images={[]}
        onSelect={() => undefined}
        pending={PLACEHOLDER_PICTURES}
      />
    </ImageGenerationCard>
  );
}
