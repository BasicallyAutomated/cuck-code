/**
 * app-links — prints the two files that make `https://<origin>/l/…` open the installed mobile app (capability
 * `reach.deepLinks`; docs/recipes/push-and-deep-links.md › Universal and app links), from the brand's
 * `app.identifier` and config/app.config.ts › DEEP_LINKS. What is not configured yet prints as a placeholder, so the
 * output shows what to fill in. A web build with the switch on emits the same files (only the configured ones).
 *
 * Usage: pnpm app-links [--brand <file>]
 */
import { parseArgs } from 'node:util';
import { DEEP_LINKS } from '../config/app.config.ts';
import {
  AASA_FILE,
  appleAppSiteAssociation,
  ASSET_LINKS_FILE,
  assetLinks,
  checkAppLinkIds,
} from '../tools/vite-plugin-brand/app-links.ts';
import { importBrand, resolveBrandFile } from './lib/load-brand.ts';

/** What the output shows for an id that is not configured yet. */
export const PLACEHOLDERS = {
  appleTeamId: '<APPLE_TEAM_ID>',
  androidFingerprint: '<SHA-256 FINGERPRINT OF THE SIGNING CERTIFICATE>',
} as const;

/** Both files' text for `identifier`, with placeholders for the missing ids (pure, for tests). */
export function appLinksReport(
  identifier: string,
  ids: { readonly appleTeamIds: readonly string[]; readonly androidCertFingerprints: readonly string[] },
): string {
  checkAppLinkIds({ identifier, ...ids });
  const teams = ids.appleTeamIds.length === 0 ? [PLACEHOLDERS.appleTeamId] : ids.appleTeamIds;
  const prints =
    ids.androidCertFingerprints.length === 0 ? [PLACEHOLDERS.androidFingerprint] : ids.androidCertFingerprints;
  return [
    `# /${AASA_FILE}  (serve as application/json, no redirect)`,
    appleAppSiteAssociation(identifier, teams),
    `# /${ASSET_LINKS_FILE}`,
    assetLinks(identifier, prints),
  ].join('\n');
}

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { brand: { type: 'string' } }, strict: true });
  const brand = await importBrand(resolveBrandFile(values.brand));
  process.stdout.write(appLinksReport(brand.app.identifier, DEEP_LINKS));
}

if (import.meta.main) await main();
