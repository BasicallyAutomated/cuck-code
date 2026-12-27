/**
 * Box — a block with an optional brand surface, corner role, elevation and border; token padding. With
 * `surface="surface" radius="panel" elevation="md"` it is a floating panel, the shell's look.
 */
import type { BoxProps } from '../types.ts';
import { layoutClasses } from '../Layout/layout.ts';
import { LayoutElement } from '../Layout/LayoutElement.tsx';
import { cx } from '../lib/cx.ts';
import styles from './Box.module.css';

export function Box({ surface, radius, elevation, border = false, ...props }: BoxProps) {
  return (
    <LayoutElement
      {...props}
      className={cx(
        styles['box'],
        surface !== undefined && styles[`surface-${surface}`],
        radius !== undefined && styles[`radius-${radius}`],
        elevation !== undefined && styles[`elevation-${elevation}`],
        border && styles['border'],
        ...layoutClasses(props),
      )}
    />
  );
}
