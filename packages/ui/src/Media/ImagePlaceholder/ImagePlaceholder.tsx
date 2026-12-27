/**
 * ImagePlaceholder — the room of a picture on its way (props and when to use it: ../../types.ts): a box of the
 * picture's shape on the sunken surface with the SwellIndicator in its middle. Decorative (aria-hidden): the region
 * around it is busy and says so.
 */
import type { CSSProperties } from 'react';
import { SwellIndicator } from '../../SwellIndicator/SwellIndicator.tsx';
import type { ImagePlaceholderProps } from '../../types.ts';
import styles from './ImagePlaceholder.module.css';

export function ImagePlaceholder({ aspect = 1 }: ImagePlaceholderProps) {
  return (
    <span
      className={styles['placeholder']}
      data-ui="image-placeholder"
      aria-hidden="true"
      style={{ '--_aspect': String(aspect > 0 ? aspect : 1) } as CSSProperties}
    >
      <SwellIndicator />
    </span>
  );
}
