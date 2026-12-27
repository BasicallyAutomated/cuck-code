import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ThemePreview } from './ThemePreview.tsx';

afterEach(cleanup);

describe('ThemePreview', () => {
  it('scopes its drawing to the theme and the scheme, and hides it from assistive technology', () => {
    const { container } = render(<ThemePreview theme="dusk" scheme="dark" />);
    const preview = container.querySelector('[data-ui="theme-preview"]');
    expect(preview).toHaveAttribute('data-theme-scope', 'dusk');
    expect(preview).toHaveAttribute('aria-hidden', 'true');
    expect(preview?.querySelector('[data-scheme="dark"]')).not.toBeNull();
    expect(preview?.textContent).toBe('');
  });
});
