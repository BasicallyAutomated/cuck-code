import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { ContrastBadge } from './ContrastBadge.tsx';
import { formatRatio } from './format.ts';

afterEach(cleanup);

describe('ContrastBadge', () => {
  it('says a pass in words, with the ratio as brand:check prints it', () => {
    render(<ContrastBadge ratio={7.12345} min={4.5} />);
    expect(screen.getByText(t('ui.contrastBadge.pass', { ratio: '7.12', min: '4.5' }))).toBeInTheDocument();
  });

  it('says a fail in words, judged on the unrounded ratio like brand:check', () => {
    const { container } = render(<ContrastBadge ratio={4.4991} min={4.5} />);
    expect(screen.getByText(t('ui.contrastBadge.fail', { ratio: '4.50', min: '4.5' }))).toBeInTheDocument();
    expect(container.querySelector('[data-ui="contrast-badge"]')).toHaveAttribute('data-pass', 'false');
  });

  it('formats like toFixed(2)', () => {
    expect(formatRatio(3)).toBe('3.00');
    expect(formatRatio(12.345)).toBe((12.345).toFixed(2));
  });
});
