/**
 * Universal links (iOS) and app links (Android) for the deep links (capability `reach.deepLinks`;
 * docs/recipes/push-and-deep-links.md › Universal and app links): the two files the web origin serves so the
 * phone opens `https://<origin>/l/…` in the installed app instead of the browser. Both name the app by the brand's
 * `app.identifier`; the team ids and certificate fingerprints come from config/app.config.ts › DEEP_LINKS. A web
 * build with the switch on emits each file that has its ids (none configured: nothing emitted).
 *
 *  - `/.well-known/apple-app-site-association` (no extension, `application/json`, never a redirect): the `/l/*`
 *    paths for `<teamId>.<identifier>`.
 *  - `/.well-known/assetlinks.json`: `delegate_permission/common.handle_all_urls` for the package and its
 *    certificates' SHA-256 fingerprints.
 * `pnpm app-links` prints both with placeholders for what is not configured yet.
 */

export const AASA_FILE = '.well-known/apple-app-site-association';
export const ASSET_LINKS_FILE = '.well-known/assetlinks.json';
/** The deep-link paths (ROUTE_SEGMENTS.link): only these open the app; every other page stays on the web. */
export const APP_LINK_PATHS = '/l/*';

export interface AppLinkIds {
  /** The app's bundle id / Android package (brand `app.identifier`). */
  readonly identifier: string;
  readonly appleTeamIds: readonly string[];
  readonly androidCertFingerprints: readonly string[];
}

const APPLE_TEAM_ID = /^[A-Z0-9]{10}$/;
const SHA256_FINGERPRINT = /^(?:[0-9A-F]{2}:){31}[0-9A-F]{2}$/;

/** Throws on a malformed id, so a typo fails the build instead of shipping a file the OS rejects. */
export function checkAppLinkIds(ids: AppLinkIds): void {
  for (const team of ids.appleTeamIds) {
    if (!APPLE_TEAM_ID.test(team)) throw new Error(`DEEP_LINKS.appleTeamIds: '${team}' is not a 10-character team id`);
  }
  for (const print of ids.androidCertFingerprints) {
    if (!SHA256_FINGERPRINT.test(print)) {
      throw new Error(
        `DEEP_LINKS.androidCertFingerprints: '${print}' is not an upper-case SHA-256 fingerprint (AB:CD:…)`,
      );
    }
  }
}

/** The apple-app-site-association document (the `applinks` service, components syntax). */
export function appleAppSiteAssociation(identifier: string, teamIds: readonly string[]): string {
  const document = {
    applinks: {
      details: [
        {
          appIDs: teamIds.map((team) => `${team}.${identifier}`),
          components: [{ '/': APP_LINK_PATHS, comment: 'Deep links (/l/<kind>/<id>) open the app.' }],
        },
      ],
    },
  };
  return `${JSON.stringify(document, null, 2)}\n`;
}

/** The Digital Asset Links statement list for the Android app. */
export function assetLinks(identifier: string, fingerprints: readonly string[]): string {
  const statements = [
    {
      relation: ['delegate_permission/common.handle_all_urls'],
      target: { namespace: 'android_app', package_name: identifier, sha256_cert_fingerprints: [...fingerprints] },
    },
  ];
  return `${JSON.stringify(statements, null, 2)}\n`;
}

/** The files a web build serves: each one whose ids are configured. */
export function appLinkFiles(ids: AppLinkIds): { readonly fileName: string; readonly source: string }[] {
  checkAppLinkIds(ids);
  return [
    ...(ids.appleTeamIds.length === 0
      ? []
      : [{ fileName: AASA_FILE, source: appleAppSiteAssociation(ids.identifier, ids.appleTeamIds) }]),
    ...(ids.androidCertFingerprints.length === 0
      ? []
      : [{ fileName: ASSET_LINKS_FILE, source: assetLinks(ids.identifier, ids.androidCertFingerprints) }]),
  ];
}
