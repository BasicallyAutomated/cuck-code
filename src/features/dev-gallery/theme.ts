/**
 * Gallery-local theme preview: writes html[data-theme] directly (the same attribute theme-boot and the app's
 * ThemeController use) without persisting anything, and restores whatever was there when the gallery
 * unmounts. `system` = no attribute (color-scheme follows the OS).
 */
import { useLayoutEffect, useState } from 'react';

export type GalleryTheme = 'system' | 'light' | 'dark';

const THEME_ATTRIBUTE = 'data-theme';

function currentTheme(): GalleryTheme {
  const value = document.documentElement.getAttribute(THEME_ATTRIBUTE);
  return value === 'light' || value === 'dark' ? value : 'system';
}

export function useGalleryTheme(): readonly [GalleryTheme, (theme: GalleryTheme) => void] {
  const [theme, setTheme] = useState<GalleryTheme>(currentTheme);

  useLayoutEffect(() => {
    const root = document.documentElement;
    const previous = root.getAttribute(THEME_ATTRIBUTE);
    return () => {
      if (previous === null) root.removeAttribute(THEME_ATTRIBUTE);
      else root.setAttribute(THEME_ATTRIBUTE, previous);
    };
  }, []);

  useLayoutEffect(() => {
    const root = document.documentElement;
    if (theme === 'system') root.removeAttribute(THEME_ATTRIBUTE);
    else root.setAttribute(THEME_ATTRIBUTE, theme);
  }, [theme]);

  return [theme, setTheme] as const;
}
