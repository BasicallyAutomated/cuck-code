/**
 * The theme toggle: shows the button (hidden without JavaScript), flips between light and dark, remembers the
 * choice (theme-boot applies it before the next first paint) and names the button for what it does next.
 */
const THEME_KEY = 'site.theme';
type Theme = 'light' | 'dark';

function resolved(root: HTMLElement): Theme {
  const explicit = root.getAttribute('data-theme');
  if (explicit === 'light' || explicit === 'dark') return explicit;
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function label(button: HTMLElement, theme: Theme): void {
  const next = theme === 'dark' ? button.dataset['labelLight'] : button.dataset['labelDark'];
  if (next !== undefined) {
    button.setAttribute('aria-label', next);
    button.setAttribute('title', next);
  }
}

function syncThemeColor(): void {
  // Both metas follow an explicit choice, so the browser's chrome matches the page.
  const color = getComputedStyle(document.body).backgroundColor;
  for (const meta of document.querySelectorAll('meta[name="theme-color"]')) meta.setAttribute('content', color);
}

export function initThemeToggle(root: HTMLElement = document.documentElement): void {
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-theme-toggle]')) {
    button.hidden = false;
    label(button, resolved(root));
    button.addEventListener('click', () => {
      const next: Theme = resolved(root) === 'dark' ? 'light' : 'dark';
      root.setAttribute('data-theme', next);
      try {
        window.localStorage.setItem(THEME_KEY, next);
      } catch {
        // Storage blocked: the choice lasts for this page only.
      }
      label(button, next);
      syncThemeColor();
    });
  }
}
