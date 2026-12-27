import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { IconTile } from './IconTile.tsx';

afterEach(cleanup);

describe('IconTile', () => {
  it('is decorative', () => {
    const { container } = render(<IconTile icon="connector" tone="accent" size="sm" />);
    const tile = container.querySelector('[data-ui="icon-tile"]');
    expect(tile).toHaveAttribute('aria-hidden', 'true');
    expect(tile?.querySelector('svg')).not.toBeNull();
  });
});
