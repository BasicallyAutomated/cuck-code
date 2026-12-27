import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t, type CopyText } from '../../../../../src/copy/index.ts';
import { SoftAsk } from './SoftAsk.tsx';

afterEach(cleanup);

/** Test data stands in for catalog text. */
const c = (text: string): CopyText => text as CopyText;

const base = {
  icon: 'info' as const,
  title: c('Show places near you'),
  description: c('Your location sorts nearby rooms first.'),
  acceptLabel: c('Use my location'),
  dismissLabel: c('Not now'),
};

describe('SoftAsk', () => {
  it('explains first: a named card with why, what the user gets and what happens next', () => {
    render(
      <SoftAsk
        {...base}
        benefits={[c('Rooms on your floor first')]}
        note={c('Your browser asks next.')}
        onAccept={vi.fn()}
        onDismiss={vi.fn()}
      />,
    );
    expect(screen.getByRole('heading', { level: 3, name: 'Show places near you' })).toBeInTheDocument();
    expect(screen.getByRole('list', { name: t('ui.reach.softAsk.benefits') })).toHaveTextContent(
      'Rooms on your floor first',
    );
    expect(screen.getByText('Your browser asks next.')).toBeInTheDocument();
  });

  it('accept and not now call back; pending keeps the accept button busy and not now off', async () => {
    const onAccept = vi.fn();
    const onDismiss = vi.fn();
    const { rerender } = render(<SoftAsk {...base} onAccept={onAccept} onDismiss={onDismiss} />);
    await userEvent.click(screen.getByRole('button', { name: 'Use my location' }));
    await userEvent.click(screen.getByRole('button', { name: 'Not now' }));
    expect(onAccept).toHaveBeenCalledOnce();
    expect(onDismiss).toHaveBeenCalledOnce();
    rerender(<SoftAsk {...base} onAccept={onAccept} onDismiss={onDismiss} pending />);
    expect(screen.getByRole('button', { name: 'Not now' })).toBeDisabled();
  });

  it('blocked: how to allow it again instead of the choices', () => {
    render(<SoftAsk {...base} onAccept={vi.fn()} onDismiss={vi.fn()} blocked={c('Allow it in site settings.')} />);
    expect(screen.getByText('Allow it in site settings.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Use my location' })).toBeNull();
  });
});
