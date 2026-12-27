import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Figure } from './Figure.tsx';

afterEach(cleanup);

describe('Figure', () => {
  it('a picture with its alternative text and caption', () => {
    render(<Figure src="blob:http://localhost/1" alt="A barn" caption="The old barn" />);
    expect(screen.getByRole('img', { name: 'A barn' })).toHaveAttribute('src', 'blob:http://localhost/1');
    expect(screen.getByRole('figure')).toHaveTextContent('The old barn');
  });

  it('busy, with no picture, while the source resolves', () => {
    render(<Figure src={null} alt="A barn" />);
    expect(screen.queryByRole('img')).toBeNull();
    expect(document.querySelector('figure')).toHaveAttribute('aria-busy', 'true');
  });
});
