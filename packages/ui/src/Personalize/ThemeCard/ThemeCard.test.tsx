import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { ThemeCard } from './ThemeCard.tsx';

afterEach(cleanup);

describe('ThemeCard', () => {
  it('shows the theme in both schemes with its name and line', () => {
    const { container } = render(
      <ThemeCard
        theme="dusk"
        name={t('gallery.personalize.themeCard.name')}
        description={t('gallery.personalize.themeCard.description')}
      />,
    );
    const previews = container.querySelectorAll('[data-ui="theme-preview"]');
    expect(previews).toHaveLength(2);
    expect([...previews].map((preview) => preview.querySelector('[data-scheme]')?.getAttribute('data-scheme'))).toEqual(
      ['light', 'dark'],
    );
    expect(screen.getByText(t('gallery.personalize.themeCard.name'))).toBeInTheDocument();
    expect(screen.getByText(t('gallery.personalize.themeCard.description'))).toBeInTheDocument();
  });

  it('draws a check while selected', () => {
    const { container, rerender } = render(
      <ThemeCard theme="default" name={t('gallery.personalize.themeCard.name')} />,
    );
    const checks = () => container.querySelectorAll('[data-ui="theme-card"] > [aria-hidden="true"]').length;
    expect(checks()).toBe(0);
    rerender(<ThemeCard theme="default" name={t('gallery.personalize.themeCard.name')} selected />);
    expect(checks()).toBe(1);
  });
});
