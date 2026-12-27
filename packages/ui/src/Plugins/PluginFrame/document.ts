/**
 * A plugin's sandbox content and theme:
 *  - `pluginContent(source)`: the plugin runtime (./plugin-runtime.html: `window.plugin`, its base styles) then the
 *    plugin's bundle as one script. SandboxFrame puts it in the apps sandbox document after the sandbox runtime (or
 *    sends it to the user-content origin's runtime page), so a plugin runs exactly where a code app runs;
 *  - `pluginTheme()`: the brand's tokens a plugin's base styles use, RESOLVED on the host (a token may refer to other
 *    tokens the frame does not have), so a plugin's panel looks like the app in either scheme.
 */
import runtime from './plugin-runtime.html?raw';

/** A bundle's text can never close its script element early. */
const inertScript = (source: string): string => source.replace(/<\/(script)/giu, '<\\/$1');

export function pluginContent(source: string): string {
  return [runtime, '<script>', inertScript(source), '</script>'].join('\n');
}

/** The tokens the runtime's base styles read, and the CSS property that resolves each on a probe element. */
const THEME_TOKENS = [
  ['--cc-color-bg', 'color'],
  ['--cc-color-surface', 'color'],
  ['--cc-color-fg', 'color'],
  ['--cc-color-fg-muted', 'color'],
  ['--cc-color-border-strong', 'color'],
  ['--cc-color-accent', 'color'],
  ['--cc-color-accent-fg', 'color'],
  ['--cc-font-sans', 'font-family'],
  ['--cc-font-size-sm', 'font-size'],
  ['--cc-font-size-md', 'font-size'],
  ['--cc-radius-field', 'border-top-left-radius'],
  ['--cc-radius-control', 'border-top-left-radius'],
  ['--cc-space-2', 'padding-top'],
  ['--cc-space-3', 'padding-top'],
] as const;

export interface PluginTheme {
  readonly scheme: 'light' | 'dark';
  readonly vars: Readonly<Record<string, string>>;
}

/** The theme to send a plugin now (read from the page's tokens; empty where the engine resolves nothing). */
export function pluginTheme(): PluginTheme {
  const root = document.documentElement;
  // A chosen theme is `data-theme`; without one the page follows the system.
  const chosen = root.getAttribute('data-theme');
  const scheme =
    chosen === 'dark' || chosen === 'light'
      ? chosen
      : typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches
        ? 'dark'
        : 'light';
  const probe = document.createElement('span');
  probe.hidden = true;
  document.body.append(probe);
  const vars: Record<string, string> = {};
  for (const [token, property] of THEME_TOKENS) {
    probe.style.setProperty(property, `var(${token})`);
    const value = getComputedStyle(probe).getPropertyValue(property).trim();
    if (value !== '') vars[token] = value;
    probe.style.removeProperty(property);
  }
  probe.remove();
  return { scheme, vars };
}
