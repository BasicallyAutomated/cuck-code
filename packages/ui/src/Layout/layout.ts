/** Shared mapping from LayoutBase token props to layout.module.css classes (Stack, Inline, Grid, Box). */
import type { SpaceStep } from '../contract/app-contract.generated.ts';
import type { StackProps } from '../types.ts';
import styles from './layout.module.css';

const stepClass = (prefix: string, step: SpaceStep | undefined): string | undefined =>
  step === undefined ? undefined : styles[`${prefix}-${step.replace('.', '-')}`];

/** Classes for the token props every layout component shares. */
export function layoutClasses(props: StackProps): (string | undefined)[] {
  return [
    stepClass('gap', props.gap),
    stepClass('padding', props.padding),
    stepClass('padding-block', props.paddingBlock),
    stepClass('padding-inline', props.paddingInline),
    props.align === undefined ? undefined : styles[`align-${props.align}`],
    props.justify === undefined ? undefined : styles[`justify-${props.justify}`],
    props.grow === true ? styles['grow'] : undefined,
    props.as === 'ul' || props.as === 'ol' ? styles['list'] : undefined,
  ];
}
