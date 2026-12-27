/** Stack — vertical flow with token gaps/padding. Layout props only: no className or style (see types.ts). */
import type { StackProps } from '../types.ts';
import { layoutClasses } from '../Layout/layout.ts';
import { LayoutElement } from '../Layout/LayoutElement.tsx';
import { cx } from '../lib/cx.ts';
import styles from './Stack.module.css';

export function Stack(props: StackProps) {
  return <LayoutElement {...props} className={cx(styles['stack'], ...layoutClasses(props))} />;
}
