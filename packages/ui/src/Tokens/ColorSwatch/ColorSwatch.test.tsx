import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ColorSwatch } from './ColorSwatch.tsx';

afterEach(cleanup);

describe('ColorSwatch', () => {
  it('paints with the token it is given (by name, never a value) and stays out of the accessibility tree', () => {
    const { container } = render(<ColorSwatch token="--cc-color-accent" size="lg" />);
    const swatch = container.querySelector<HTMLElement>('[data-ui="color-swatch"]');
    expect(swatch?.style.getPropertyValue('--_swatch')).toBe('var(--cc-color-accent)');
    expect(swatch).toHaveAttribute('aria-hidden', 'true');
    expect(swatch).toHaveAttribute('data-token', '--cc-color-accent');
  });
});
