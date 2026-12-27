/**
 * Figure — a picture with its alternative text and an optional caption (the props' JSDoc in ../types.ts says when to
 * use it). While the source resolves, a Skeleton of a picture's shape (decorative; the figure is busy). The picture
 * keeps its own proportions, never wider than its column.
 */
import type { FigureProps } from '../types.ts';
import { Skeleton } from '../Skeleton/Skeleton.tsx';
import styles from './Figure.module.css';

export function Figure({ src, alt, caption }: FigureProps) {
  return (
    <figure className={styles['figure']} data-ui="figure" aria-busy={src === null}>
      {src === null ? (
        <span className={styles['placeholder']}>
          <Skeleton shape="block" size="lg" />
        </span>
      ) : (
        <img className={styles['image']} src={src} alt={alt} decoding="async" />
      )}
      {caption === undefined ? null : <figcaption className={styles['caption']}>{caption}</figcaption>}
    </figure>
  );
}
