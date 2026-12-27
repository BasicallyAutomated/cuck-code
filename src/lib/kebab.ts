/**
 * The brand's kebab-case rule (brand/derive.ts re-exports it): one implementation for the app, Vite, scripts and
 * tests, so a slug derived in the app (the deep-link scheme) matches the one brand-sync writes.
 */

/**
 * Kebab-case compatible with Rust `heck::AsKebabCase` (what tauri-bundler applies to productName for
 * the deb `Package:` and the RPM name): word boundaries at lower→Upper, at an acronym→Word transition
 * (`HTTPServer` → `http-server`), at letter↔digit changes are NOT split, and at any non-alphanumeric.
 */
export function kebab(input: string): string {
  const words: string[] = [];
  let current = '';
  const chars = Array.from(input);
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i] ?? '';
    const isAlnum = /[\p{L}\p{N}]/u.test(c);
    if (!isAlnum) {
      if (current) words.push(current);
      current = '';
      continue;
    }
    const prev = chars[i - 1] ?? '';
    const next = chars[i + 1] ?? '';
    const isUpper = c !== c.toLowerCase() && c === c.toUpperCase();
    const prevLower = prev !== '' && prev === prev.toLowerCase() && prev !== prev.toUpperCase();
    const prevUpper = prev !== '' && prev !== prev.toLowerCase() && prev === prev.toUpperCase();
    const nextLower = next !== '' && next === next.toLowerCase() && next !== next.toUpperCase();
    if (current && isUpper && (prevLower || (prevUpper && nextLower))) {
      words.push(current);
      current = '';
    }
    current += c;
  }
  if (current) words.push(current);
  return words.map((w) => w.toLowerCase()).join('-');
}

/**
 * The project folder an app keeps its own files in (an agent's rules and written tools): a dot, then the name in
 * lower case without its separators. "Acme Code" → `.acmecode`. brand/derive.ts re-exports it for the app's tooling;
 * the reference server derives it from APP_NAME (server/core/config.ts › APP_FOLDER), the CLI from the brand.
 */
export const appFolderOf = (appName: string): string => `.${kebab(appName).replaceAll('-', '')}`;

/**
 * The folder an app keeps its PROJECT DATA in (plans, knowledge, lane trees, sync bundles): a dot, then the kebab-case
 * name (`.acme-code` for "Acme Code"). A brand names its own through `app.cli` (brand/derive.ts › projectFolderOf: the
 * command, or an explicit `projectFolder`); the reference server derives this from APP_NAME unless PROJECT_FOLDER
 * names one (server/core/config.ts).
 */
export const projectFolderFromName = (appName: string): string => `.${kebab(appName)}`;

/**
 * The project data folder (plans, knowledge, lane trees, sync bundles; also the CLI's settings folder):
 * `app.cli.projectFolder` when the brand sets it, else a dot and the CLI command (brand/derive.ts › cliNamesOf's
 * rule: `app.cli.command`, else the slug, so `.acme-code` for "Acme Code"). brand/derive.ts re-exports it; the app
 * imports it from here, since src reaches the brand only through '#brand'.
 */
export function projectFolderOf(app: {
  readonly name: string;
  readonly cli?: { readonly command: string; readonly package: string; readonly projectFolder?: string };
}): string {
  return app.cli?.projectFolder ?? `.${app.cli?.command ?? kebab(app.name)}`;
}
