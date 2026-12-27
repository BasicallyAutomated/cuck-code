/**
 * Switches between the light and dark theme (src/client/theme.ts does the switching; theme-boot applies the saved
 * choice before the first paint). Without JavaScript it stays hidden and the page follows the system theme.
 * Both labels travel as data attributes: the script names the button for the theme it switches to.
 */
import { html, type SafeHtml } from '../html.ts';
import { icon } from '../icons.ts';

export interface ThemeToggleProps {
  readonly toDark: string;
  readonly toLight: string;
}

export function ThemeToggle({ toDark, toLight }: ThemeToggleProps): SafeHtml {
  return html`<button
    class="c-icon-button c-theme-toggle"
    type="button"
    data-theme-toggle
    data-label-dark="${toDark}"
    data-label-light="${toLight}"
    aria-label="${toDark}"
    title="${toDark}"
    hidden
  >
    <span class="c-scheme-light">${icon('moon')}</span><span class="c-scheme-dark">${icon('sun')}</span>
  </button>`;
}
