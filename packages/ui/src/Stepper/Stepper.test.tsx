import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import type { StepSpec } from '../types.ts';
import { Stepper } from './Stepper.tsx';

afterEach(cleanup);

const STEPS: readonly StepSpec[] = [
  { id: 'account', label: t('gallery.stepper.account'), description: t('gallery.stepper.accountDescription') },
  { id: 'workspace', label: t('gallery.stepper.workspace') },
  { id: 'invite', label: t('gallery.stepper.invite') },
];

describe('Stepper', () => {
  it('is a named ordered list; each step says its state in words, the current one is aria-current="step"', () => {
    render(<Stepper label={t('gallery.stepper.label')} steps={STEPS} current={1} />);
    const list = screen.getByRole('list', { name: t('gallery.stepper.label') });
    expect(list.tagName).toBe('OL');
    const steps = within(list).getAllByRole('listitem');
    expect(steps.map((step) => step.textContent)).toEqual([
      `${t('gallery.stepper.account')}, ${t('ui.stepper.completed')}`,
      `2${t('gallery.stepper.workspace')}, ${t('ui.stepper.current')}`,
      `3${t('gallery.stepper.invite')}, ${t('ui.stepper.upcoming')}`,
    ]);
    expect(steps[1]).toHaveAttribute('aria-current', 'step');
    expect(steps[0]).not.toHaveAttribute('aria-current');
  });

  it('shows descriptions only when vertical', () => {
    const { rerender } = render(<Stepper label={t('gallery.stepper.label')} steps={STEPS} current={0} />);
    expect(screen.queryByText(t('gallery.stepper.accountDescription'))).not.toBeInTheDocument();
    rerender(<Stepper label={t('gallery.stepper.label')} steps={STEPS} current={0} orientation="vertical" />);
    expect(screen.getByText(t('gallery.stepper.accountDescription'))).toBeInTheDocument();
  });

  it('marks every step completed past the end', () => {
    render(<Stepper label={t('gallery.stepper.label')} steps={STEPS} current={STEPS.length} />);
    for (const step of screen.getAllByRole('listitem')) {
      expect(step).toHaveTextContent(t('ui.stepper.completed'));
      expect(step).not.toHaveAttribute('aria-current');
    }
  });
});
