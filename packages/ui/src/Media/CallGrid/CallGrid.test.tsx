import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { CallGrid } from './CallGrid.tsx';

afterEach(cleanup);

const LABEL = t('gallery.calls.callGrid.label');

describe('CallGrid', () => {
  it('is a named region whose columns follow the count', () => {
    const { container, rerender } = render(
      <CallGrid label={LABEL} count={1}>
        <span />
      </CallGrid>,
    );
    expect(screen.getByRole('region', { name: LABEL })).toBeInTheDocument();
    expect(container.querySelector('[data-columns]')).toHaveAttribute('data-columns', '1');
    rerender(
      <CallGrid label={LABEL} count={3}>
        <span />
      </CallGrid>,
    );
    expect(container.querySelector('[data-columns]')).toHaveAttribute('data-columns', '2');
    rerender(
      <CallGrid label={LABEL} count={7}>
        <span />
      </CallGrid>,
    );
    expect(container.querySelector('[data-columns]')).toHaveAttribute('data-columns', '3');
  });

  it('puts a featured tile on the stage beside the others', () => {
    render(
      <CallGrid label={LABEL} count={2} featured={<p>{t('ui.call.screenOf', { name: 'Sam' })}</p>}>
        <span />
      </CallGrid>,
    );
    expect(screen.getByText(t('ui.call.screenOf', { name: 'Sam' }))).toBeInTheDocument();
  });
});
