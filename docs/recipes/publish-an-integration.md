<!-- feature-file: integrations -->

# Publish an integration

The integrations directory (the Integrations tab, `src/features/integrations`, `CAPABILITIES.integrations.directory`)
lists what a person can connect: **services** (outside products acting through the public API with the scopes the
person grants) and **plugins** (code that runs inside the app, [write-a-plugin](write-a-plugin.md)). Each entry is an
`Integration` from the integrations API (`src/api/contract/integrations.ts`). This recipe is what a publisher provides
and what the backend must do; the mock plays the rules (`src/api/worker/mock/integrations.ts`, data in
`src/mocks/integrations.mock.ts`).

The reference server implements the backend side in `server/features/integrations/` (the directory, install with exact consent, settings, installed plugins and their storage): `pnpm check:backend --url <the engine> --token <launch token> --area integrations`, [backend overview › Integrations and plugins](../backend/README.md#integrations-and-plugins).

## What a publisher provides

1. **The listing:** `name`, a one-line `summary` (the card), a `description` (the details), a `category`
   (`INTEGRATION_CATEGORIES`), the publisher's name and site.
2. **For a service:** the scopes it needs (`API_SCOPES`, the fewest that work) and an OAuth app (registered through
   the developers API) whose `scopes` cover them. Settings the person fills in after install as `configFields`
   (`text`, `select`, `switch`; the app draws them with `ConfigFields`). OAuth apps are registered in the Developers
   tab, whose own recipe has the developers API's backend checklist (the two tabs are removable separately).
3. **For a plugin:** its manifest and bundle. Its consent screen lists its permissions and extension points, not
   scopes (`scopes` is empty).

## Backend checklist

4. **Review before listing.** Run `validatePluginManifest` on every plugin version; check the publisher before marking
   them `verified` (unverified ones get a warning on the consent screen). Keep a version history; a new version that
   asks for more permissions must be consented to again.
5. **Install = record the grant.** `installIntegration` must carry exactly the integration's `scopes` (a partial or
   wider grant answers `validation`) and its required settings filled (`validation` otherwise). For a service, mint
   its tokens server to server (they never reach the app). For a plugin, add it to the person's installed plugins
   (`listPlugins`) and serve its bundle (`getPluginBundle`, by version).
6. **Settings** (`updateIntegration`): check required fields; an installation whose settings are incomplete, or whose
   service lost access, reports `status: 'needs_attention'`.
7. **Uninstall** revokes a service's tokens at once, and removes a plugin with its storage.
8. **Plugin storage** (`getPluginStorage`, `setPluginStorageItem`): per plugin and person, only for a plugin that
   declared `storage`, within `PLUGIN_STORAGE_QUOTAS` (`quota_exceeded` past them).
9. **Events.** Publish `integration.installed` / `integration.uninstalled` to webhooks (the catalog).

## The consent screen

The app shows `ConsentDialog` before installing: who publishes it, verified or not, what it will be able to see and do
(the scopes' or permissions' words from `src/copy/en/platform.ts`), and where to remove it. Its rules are
[10 Patterns › Consent and permissions](../design-bible/10-patterns.md#consent-and-permissions); keep the backend's own
OAuth consent page in the same words.

## Remove it

The directory alone: `CAPABILITIES.integrations.directory`. The whole tab: `pnpm feature:remove integrations` (the
plugin runtime keeps the plugin endpoints while `CAPABILITIES.plugins.runtime` reads them).

## Tests to add

- `tests/unit/features/integrations/api.test.ts` proves the install, settings, uninstall and storage rules on the mock;
  port its cases to your server.

**Done when:** `pnpm verify` is green, and an integration installs, configures and uninstalls against your server.
