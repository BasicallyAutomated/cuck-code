import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { IconButton } from './IconButton.tsx';

afterEach(cleanup);

describe('IconButton', () => {
  it('takes its accessible name from the label, and the icon is decorative', () => {
    const label = t('gallery.actions.iconSettings');
    render(<IconButton icon="close" label={label} />);
    const button = screen.getByRole('button', { name: label });
    expect(button).toHaveAttribute('data-ui', 'icon-button');
    const svg = button.querySelector('svg');
    expect(svg).toHaveAttribute('aria-hidden', 'true');
    expect(svg).toHaveAttribute('data-ui', 'icon');
  });

  it('exposes the toggle state through aria-pressed', () => {
    const label = t('gallery.actions.iconSettings');
    const { rerender } = render(<IconButton icon="close" label={label} pressed={false} tooltip={false} />);
    expect(screen.getByRole('button', { name: label })).toHaveAttribute('aria-pressed', 'false');
    rerender(<IconButton icon="close" label={label} pressed tooltip={false} />);
    expect(screen.getByRole('button', { name: label })).toHaveAttribute('aria-pressed', 'true');
  });
});
