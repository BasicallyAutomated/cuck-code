import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { SwellIndicator } from './SwellIndicator.tsx';

afterEach(cleanup);

describe('SwellIndicator', () => {
  it('is the decorative, stamped tag eye watching without a label: the lid, the line and the pupil', () => {
    const { container } = render(<SwellIndicator />);
    const svg = container.querySelector('svg');
    expect(svg).toHaveAttribute('data-ui', 'swell-indicator');
    expect(svg).toHaveAttribute('aria-hidden', 'true');
    expect(svg).toHaveAttribute('data-motion', 'loop');
    expect(svg).toHaveAttribute('data-state', 'watching');
    expect(svg).toHaveAttribute('data-ink', 'brand');
    expect(svg?.querySelectorAll('path')).toHaveLength(4);
    expect(svg?.querySelectorAll('circle')).toHaveLength(1);
    expect(container.textContent).toBe('');
  });

  it('shows its label beside the swell as plain text, never as a live region', () => {
    const label = t('gallery.content.swellLabel');
    const { container } = render(<SwellIndicator label={label} />);
    expect(screen.getByText(label)).toBeVisible();
    expect(container.querySelector('[role], [aria-live]')).toBeNull();
    expect(container.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
  });

  it('renders the compact mark as a distinct size of the same watcher', () => {
    const { container } = render(
      <>
        <SwellIndicator />
        <SwellIndicator compact />
      </>,
    );
    const [regular, compact] = container.querySelectorAll('svg');
    expect(compact?.getAttribute('class')).not.toBe(regular?.getAttribute('class'));
    expect(compact?.querySelectorAll('circle')).toHaveLength(1);
  });
});
