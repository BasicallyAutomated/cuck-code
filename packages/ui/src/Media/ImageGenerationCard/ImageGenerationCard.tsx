/**
 * ImageGenerationCard — one image generation (props and when to use it: ../../types.ts): an outlined ItemCard named
 * by its prompt (a heading) with the `generate` icon and the `kind` Badge; under the prompt the `meta` line, "Generating…"
 * while pending or the `error` in the danger ink; then the pictures (`children`, an ImageVariations) and the actions.
 * `aria-busy` while pending.
 */
import { t } from '../../adapters/strings.ts';
import { Badge } from '../../Badge/Badge.tsx';
import { ItemCard } from '../../ItemCard/ItemCard.tsx';
import { Text } from '../../Text/Text.tsx';
import type { ImageGenerationCardProps } from '../../types.ts';

export function ImageGenerationCard({
  prompt,
  kind,
  meta,
  children,
  actions,
  actionsLabel,
  status = 'complete',
  error,
  headingLevel = 3,
}: ImageGenerationCardProps) {
  const subtitle =
    status === 'error' && error !== undefined ? (
      <Text size="sm" tone="danger">
        {error}
      </Text>
    ) : status === 'pending' ? (
      t('ui.image.generating')
    ) : (
      meta
    );
  return (
    <div data-ui="image-generation-card" data-status={status}>
      <ItemCard
        variant="outline"
        icon="generate"
        title={prompt}
        headingLevel={headingLevel}
        labelledByTitle
        busy={status === 'pending'}
        {...(subtitle === undefined ? {} : { subtitle })}
        {...(kind === undefined ? {} : { badges: <Badge tone="accent">{kind}</Badge> })}
        {...(actions === undefined || actions.length === 0
          ? {}
          : { actions, actionsLabel: actionsLabel ?? t('ui.image.actions') })}
      >
        {children}
      </ItemCard>
    </div>
  );
}
