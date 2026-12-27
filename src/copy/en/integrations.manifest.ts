/**
 * The integrations feature's strings its manifest shows before its tab's catalog (./integrations.ts) loads: palette commands,
 * settings section titles, notification kinds. Part of the start-up catalog (./core.ts); the rest of the `integrations`
 * namespace loads with the tab (the manifest's `copy`). Same namespace, so the keys read `integrations.…` either way.
 */
export const integrationsManifestCopy = {
  commands: {
    browse: 'Browse integrations',
    browseKeywords: 'integrations apps connect install directory',
    plugins: 'Manage plugins',
    pluginsKeywords: 'plugins extensions add-ons',
  },
} as const;
