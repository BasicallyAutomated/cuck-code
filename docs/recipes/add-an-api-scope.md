# Add an API scope

A scope is one thing an API key, an OAuth app or an installed integration may read or do through the public API
(`messages:read`). The scopes are ONE list in `src/api/contract/scopes.ts`: `API_SCOPES` (the names, in order) and
`API_SCOPE_SPECS` (one entry per scope, in the same order):

```ts
{ scope: 'profile:read', key: 'profileRead', resource: 'profile', access: 'read', sensitive: false },
```

- `key`: the copy key's last segment (`platform.scopes.profileRead`);
- `resource`: what it is about; pickers group by it;
- `access`: `read` (sees) or `write` (changes); consent screens group by it ("It can see", "It can do");
- `sensitive`: it reaches private content or acts for the person; consent screens and pickers mark it.

Who reads the list, with no change needed for a new scope:

- `scopeGroups()` and `scopeOptionGroups()` in `src/app/platform/vocabulary.ts`: the consent and detail lists
  (`ScopeList`) and the pickers (`CheckboxGroup` options);
- the HTTP schemas of keys, OAuth apps and integrations (`z.enum(API_SCOPES)`), and the OpenAPI document.

<!-- feature: developers -->

- the Developers tab: the API key dialog and the OAuth app dialog pick scopes with `scopeOptionGroups()`
  (`src/features/developers/views/CreateKeyDialog.tsx`, `src/features/developers/views/OAuthAppDialog.tsx`);

<!-- /feature -->
<!-- feature: integrations -->

- the Integrations tab: what a service integration may see and do, from `scopeGroups()` (`accessGroups` in
  `src/features/integrations/describe.ts`).

<!-- /feature -->

Plugins do not use API scopes: they ask for plugin permissions (`PLUGIN_PERMISSION_SPECS` in
`src/api/contract/plugin-manifest.ts`), a separate list with its own words under `platform.permissions`.

## Steps

1. **Name it** `<resource>:<access>` (`files:read`), or a verb for an action that is neither (`webhooks:manage`).
   Never widen an existing scope's meaning after release: add a new one.
2. **Add it** to `API_SCOPES` and its entry to `API_SCOPE_SPECS`, at the same place in both lists (a test compares
   their order). The `satisfies` clause checks the entry's shape.
3. **A new resource?** Add it to the `resource` union of `ApiScopeSpec`, its icon to the resource icon map at the top
   of `src/app/platform/vocabulary.ts` (a record over the union: a missing icon is a compile error), and its group
   title under `platform.scopeResources` in `src/copy/en/platform.ts`.
4. **Its words.** Add `title` and `description` under `platform.scopes.<key>` in `src/copy/en/platform.ts`, in the
   person's terms ("Read your documents", "Their text and versions."). Consent screens show them as written.
5. **The backend enforces it:** every public endpoint names the scope it needs, and a token without it is refused
   `forbidden`. A server keeps that table from `API_SCOPE_SPECS`.
6. **OpenAPI.** Run `pnpm contract:openapi`: the scope enums in `docs/openapi.json` come from the list.
7. **Look at it:** `pnpm dev`, create an API key and find the scope under its resource, marked when sensitive.

## Tests to add

- `tests/unit/plugins/catalogs.test.ts`: "every scope and permission has its words" checks the two lists match and
  the copy exists; "groups scopes as "It can see" / "It can do", and offers each in a picker" covers the pickers.
  Add a case there if the scope is the first of a new resource or access.
- On your server: a test per endpoint that a token without the scope is refused.

**Done when:** the scope shows in the pickers and consent screens with its words, and `pnpm verify` is green.
