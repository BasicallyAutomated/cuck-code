/**
 * Stepper — a named ordered list of steps. Each step's state shows three ways: the marker's shape (a tick on an
 * accent disc when completed, an accent ring around the number when current, a quiet ring when upcoming), the
 * current label's weight, and words for screen readers ("completed", "current step", "not started"). The
 * current step also carries `aria-current="step"`. Display only: it holds nothing focusable.
 *
 * Horizontal steppers on compact layouts keep only the current step's label visible (the others stay in the
 * accessibility tree), so the markers keep one row at any text size.
 */
import { t } from '../adapters/strings.ts';
import type { StepperProps } from '../types.ts';
import { Icon } from '../Icon/Icon.tsx';
import { cx } from '../lib/cx.ts';
import { formatCount } from '../lib/count.ts';
import hidden from '../primitives/visually-hidden.module.css';
import styles from './Stepper.module.css';

type StepState = 'completed' | 'current' | 'upcoming';

const stateWords = (state: StepState) => {
  switch (state) {
    case 'completed':
      return t('ui.stepper.completed');
    case 'current':
      return t('ui.stepper.current');
    case 'upcoming':
      return t('ui.stepper.upcoming');
  }
};

export function Stepper({ label, steps, current, orientation = 'horizontal' }: StepperProps) {
  return (
    <ol aria-label={label} data-ui="stepper" className={cx(styles['stepper'], styles[orientation])}>
      {steps.map((step, index) => {
        const state: StepState = index < current ? 'completed' : index === current ? 'current' : 'upcoming';
        return (
          <li
            key={step.id}
            className={cx(styles['step'], styles[state])}
            aria-current={state === 'current' ? 'step' : undefined}
          >
            <span className={styles['marker']} aria-hidden="true">
              {state === 'completed' ? <Icon name="check" size="sm" /> : formatCount(index + 1)}
            </span>
            <span className={styles['text']}>
              <span className={styles['label']}>
                {step.label}
                <span className={hidden['visually-hidden']}>{`, ${stateWords(state)}`}</span>
              </span>
              {orientation === 'vertical' && step.description !== undefined ? (
                <span className={styles['description']}>{step.description}</span>
              ) : null}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
