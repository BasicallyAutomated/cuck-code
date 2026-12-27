/**
 * Every name the native tooling needs, derived from the brand with the bundler-mirroring helpers in
 * brand/derive.ts. Scripts, CI and docs read these (directly or via `scripts/brand-env.ts`) — never literals.
 */
import {
  bundleArtifactNames,
  cliNamesOf,
  desktopFileName,
  flatpakAppId,
  linuxPackageName,
  slugOf,
  type BundleArtifactNames,
} from '../../brand/derive.ts';
import type { BrandConfig } from '../../brand/types.ts';

export interface BrandNames {
  readonly appName: string;
  /** kebab(appName): Tauri mainBinaryName, Linux binary/icon name, StartupWMClass. */
  readonly slug: string;
  readonly identifier: string;
  /** Debian `Package:` / RPM `Name:`. */
  readonly pkgName: string;
  /** The .desktop basename tauri-bundler installs in the .deb/.rpm (raw productName). */
  readonly desktopFile: string;
  /** Flatpak app-id = AppStream component id. */
  readonly flatpakId: string;
  /** AppStream metainfo basename (named by component id). */
  readonly metainfoFile: string;
  readonly artifacts: BundleArtifactNames;
  /** The CLI's command (bin) and npm package name (`app.cli`, default the slug). */
  readonly cliCommand: string;
  readonly cliPackage: string;
}

export function brandNames(brand: BrandConfig): BrandNames {
  const appName = brand.app.name;
  const flatpakId = flatpakAppId(brand.app.identifier);
  return {
    appName,
    slug: slugOf(appName),
    identifier: brand.app.identifier,
    pkgName: linuxPackageName(appName),
    desktopFile: desktopFileName(appName),
    flatpakId,
    metainfoFile: `${flatpakId}.metainfo.xml`,
    artifacts: bundleArtifactNames(appName),
    cliCommand: cliNamesOf(brand.app).command,
    cliPackage: cliNamesOf(brand.app).package,
  };
}
