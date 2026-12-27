import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { TokenSample } from './TokenSample.tsx';

afterEach(cleanup);

const sample = (container: HTMLElement) => container.querySelector<HTMLElement>('[data-ui="token-sample"]');

describe('TokenSample', () => {
  it('shows a token by name, decoratively', () => {
    const { container } = render(<TokenSample kind="radius" token="--cc-radius-control" />);
    expect(sample(container)?.style.getPropertyValue('--_token')).toBe('var(--cc-radius-control)');
    expect(sample(container)).toHaveAttribute('aria-hidden', 'true');
    expect(sample(container)).toHaveAttribute('data-kind', 'radius');
  });

  it('motion: takes its easing (standard by default), and moves only when played flips', () => {
    const { container, rerender } = render(<TokenSample kind="motion" token="--cc-duration-base" />);
    expect(sample(container)?.style.getPropertyValue('--_easing')).toBe('var(--cc-easing-standard)');
    const dot = (): Element | null | undefined => sample(container)?.firstElementChild;
    const before = dot()?.className;
    rerender(<TokenSample kind="motion" token="--cc-duration-base" easing="--cc-easing-glide" played />);
    expect(sample(container)?.style.getPropertyValue('--_easing')).toBe('var(--cc-easing-glide)');
    expect(dot()?.className).not.toBe(before);
  });
});
