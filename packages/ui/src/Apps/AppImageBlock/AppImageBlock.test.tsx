import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { TestApp } from '../../../../../tests/unit/ui/apps-fixtures.tsx';

afterEach(cleanup);

const URL = 'https://images.example.com/a.png';

describe('AppImageBlock', () => {
  it('shows its shape until the runtime resolves the source, then the picture with its description', () => {
    const blocks = [{ id: 'i', type: 'image', src: URL, alt: 'A red barn' }] as const;
    const { rerender } = render(<TestApp blocks={blocks} />);
    expect(screen.queryByRole('img')).toBeNull();
    expect(document.querySelector('[data-ui="figure"]')).toHaveAttribute('aria-busy', 'true');
    rerender(<TestApp blocks={blocks} images={{ [URL]: 'blob:http://localhost/1' }} />);
    expect(screen.getByRole('img', { name: 'A red barn' })).toHaveAttribute('src', 'blob:http://localhost/1');
  });
});
