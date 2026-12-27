/**
 * ImageVariations — generated pictures to choose among (props and when to use it: ../../types.ts): a group named by
 * `label`, `aria-busy` while `pending` placeholders show, holding one ImageOption per image ("Variation 2 of 4") and
 * then the placeholders. Two columns (one for a single picture).
 */
import { t } from '../../adapters/strings.ts';
import { formatCount } from '../../Chat/format.ts';
import { cx } from '../../lib/cx.ts';
import type { ImageVariationsProps } from '../../types.ts';
import { ImageOption } from '../ImageOption/ImageOption.tsx';
import { ImagePlaceholder } from '../ImagePlaceholder/ImagePlaceholder.tsx';
import styles from './ImageVariations.module.css';

export function ImageVariations({
  label,
  images,
  selectedId = null,
  onSelect,
  pending = 0,
  pendingAspect = 1,
}: ImageVariationsProps) {
  const total = images.length + pending;
  return (
    <div
      role="group"
      aria-label={label}
      aria-busy={pending > 0 ? true : undefined}
      className={cx(styles['grid'], total === 1 && styles['single'])}
      data-ui="image-variations"
    >
      {images.map((image, index) => (
        <ImageOption
          key={image.id}
          src={image.src}
          alt={image.alt}
          label={t('ui.image.variation', { index: formatCount(index + 1), count: formatCount(total) })}
          selected={image.id === selectedId}
          onSelect={() => {
            onSelect(image.id);
          }}
          aspect={image.height > 0 ? image.width / image.height : 1}
          {...(image.badge === undefined ? {} : { badge: image.badge })}
        />
      ))}
      {Array.from({ length: pending }, (_, index) => (
        // Placeholders have no identity but their place.
        <ImagePlaceholder key={`pending-${String(index)}`} aspect={pendingAspect} />
      ))}
    </div>
  );
}
