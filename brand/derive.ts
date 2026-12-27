/**
 * Names derived from the brand — NEVER hand-entered anywhere else. These mirror tauri-bundler's
 * rules so docs, scripts, CI and smoke tests always match what the bundler actually produces.
 * Environment-neutral (used by the app, Vite, scripts and tests).
 */

import { appFolderOf, kebab, projectFolderOf } from '../src/lib/kebab.ts';
import { WORDMARK_EYE_O, wordmarkEyeOOf, wordmarkShowsEye, wordmarkWordsOf } from '../src/lib/wordmark.ts';

export { appFolderOf, kebab, projectFolderOf };
export { WORDMARK_EYE_O, wordmarkEyeOOf, wordmarkShowsEye, wordmarkWordsOf };

/** URL/filename-safe slug; also the Tauri `mainBinaryName`. */
export const slugOf = (appName: string): string => kebab(appName);

/** The CLI's command and npm package name: `app.cli` when the brand sets it, else the slug for both. */
export function cliNamesOf(app: {
  readonly name: string;
  readonly cli?: { readonly command: string; readonly package: string };
}): { readonly command: string; readonly package: string } {
  return app.cli ?? { command: slugOf(app.name), package: slugOf(app.name) };
}

/** Debian `Package:` / RPM `Name:` as tauri-bundler writes them. */
export const linuxPackageName = (appName: string): string => kebab(appName);

/** The .desktop file basename tauri-bundler installs for deb/rpm. */
export const desktopFileName = (appName: string): string => `${appName}.desktop`;

/** Flatpak app-id / AppStream component id. */
export const flatpakAppId = (identifier: string): string => identifier;

export interface BundleArtifactNames {
  readonly binary: string;
  readonly binaryWindows: string;
  readonly macApp: string;
  readonly debGlob: string;
  readonly rpmGlob: string;
  readonly nsisGlob: string;
  readonly msiGlob: string;
  readonly dmgGlob: string;
  readonly flatpakBundle: string;
}

/**
 * Artifact names/globs per bundle type (version-agnostic globs for CI and smoke scripts). tauri-bundler names
 * every installer FILE after the raw productName, even on Linux, where only the package metadata
 * (`Package:`, RPM `Name:`) is kebab-cased: for productName `My App`, `My App_1.0.0_amd64.deb` holds package
 * `my-app` and `My App-1.0.0-1.x86_64.rpm` (`<name>-<version>-<release>.<arch>.rpm`) is RPM `my-app`. In each
 * glob, `*` stands for version, release and architecture; the name part is literal, so quote it when it reaches
 * a shell (`shGlob`, `pwshQuote`).
 */
export function bundleArtifactNames(appName: string): BundleArtifactNames {
  const slug = slugOf(appName);
  return {
    binary: slug,
    binaryWindows: `${slug}.exe`,
    macApp: `${appName}.app`,
    debGlob: `${appName}_*_*.deb`,
    rpmGlob: `${appName}-*.rpm`,
    nsisGlob: `${appName}_*-setup.exe`,
    msiGlob: `${appName}_*.msi`,
    dmgGlob: `${appName}_*.dmg`,
    flatpakBundle: `${slug}.flatpak`,
  };
}
