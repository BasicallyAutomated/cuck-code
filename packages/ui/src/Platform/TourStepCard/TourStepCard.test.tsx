import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { TourStepCard } from './TourStepCard.tsx';

afterEach(cleanup);

const title = t('gallery.platform.tourStepCard.title');
const body = t('gallery.platform.tourStepCard.body');

describe('TourStepCard', () => {
  it('a middle step: progress, Back, Next and Skip', async () => {
    const user = userEvent.setup();
    const onNext = vi.fn();
    const onBack = vi.fn();
    const onSkip = vi.fn();
    render(
      <TourStepCard title={title} body={body} index={1} count={3} onNext={onNext} onBack={onBack} onSkip={onSkip} />,
    );
    expect(screen.getByText(t('ui.tour.step', { index: '2', count: '3' }))).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: t('ui.tour.back') }));
    await user.click(screen.getByRole('button', { name: t('ui.tour.next') }));
    await user.click(screen.getByRole('button', { name: t('ui.tour.skip') }));
    expect([onBack, onNext, onSkip].map((fn) => fn.mock.calls.length)).toEqual([1, 1, 1]);
  });

  it('the first step has no Back; the last says Done and has no Skip', () => {
    const { rerender } = render(
      <TourStepCard title={title} body={body} index={0} count={2} onNext={vi.fn()} onBack={vi.fn()} onSkip={vi.fn()} />,
    );
    expect(screen.queryByRole('button', { name: t('ui.tour.back') })).toBeNull();
    rerender(
      <TourStepCard title={title} body={body} index={1} count={2} onNext={vi.fn()} onBack={vi.fn()} onSkip={vi.fn()} />,
    );
    expect(screen.getByRole('button', { name: t('ui.tour.done') })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: t('ui.tour.skip') })).toBeNull();
  });
});
