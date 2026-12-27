/**
 * ImageOption — one picture to choose (props and when to use it: ../../types.ts): a Pressable toggle
 * (`aria-pressed`) named by `label` and described by the picture's `alt`, drawing the image (or an
 * ImagePlaceholder while `src` is null) at its shape, an accent ring and a check when chosen, and the `badge`.
 */
import { useId, type CSSProperties } from 'react';
import { formatFacts } from '../../Chat/format.ts';
import { Icon } from '../../Icon/Icon.tsx';
import { cx } from '../../lib/cx.ts';
import { Pressable } from '../../primitives/Pressable.tsx';
import hidden from '../../primitives/visually-hidden.module.css';
import type { ImageOptionProps } from '../../types.ts';
import { ImagePlaceholder } from '../ImagePlaceholder/ImagePlaceholder.tsx';
import styles from './ImageOption.module.css';

export function ImageOption({ src, alt, label, selected, onSelect, badge, aspect = 1 }: ImageOptionProps) {
  const describedBy = useId();
  return (
    <Pressable
      appearance="bare"
      className={cx(styles['option'], selected && styles['selected'])}
      data-ui="image-option"
      aria-pressed={selected}
      aria-label={label}
      aria-describedby={describedBy}
      onClick={onSelect}
    >
      <span id={describedBy} className={hidden['visually-hidden']}>
        {formatFacts(badge === undefined ? [alt] : [alt, badge])}
      </span>
      {src === null ? (
        <ImagePlaceholder aspect={aspect} />
      ) : (
        <img
          className={styles['image']}
          src={src}
          alt=""
          draggable={false}
          style={{ '--_aspect': String(aspect > 0 ? aspect : 1) } as CSSProperties}
        />
      )}
      {selected ? (
        <span className={styles['check']} aria-hidden="true">
          <Icon name="check" size="sm" />
        </span>
      ) : null}
      {badge === undefined ? null : (
        <span className={styles['badge']} aria-hidden="true">
          {badge}
        </span>
      )}
    </Pressable>
  );
}
