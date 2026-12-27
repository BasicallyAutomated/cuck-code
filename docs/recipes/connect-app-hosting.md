# Connect app hosting

Apps (the Apps tab, the chat's `app` parts) are hosted by the backend through the apps API
(`src/api/contract/apps.ts`, `appsApi`). The template ships the contract, the mock that plays every rule
(`src/api/worker/mock/apps.ts` over `src/api/worker/mock/app-store.ts`) and the client. This recipe is the
backend's checklist, then the client switch for code apps. Read [connect-a-real-backend](connect-a-real-backend.md)
first: the apps API connects like every other API. The rules for what apps may do are
[11 Apps](../design-bible/11-apps.md).

## Backend checklist: documents and versions

1. **Validate every document you store** (create, update, restore) with the contract's rules:
   `validateAppDocument` (`src/api/contract/app-validate.ts`) — run the TypeScript on the server, or port it and
   prove the port against the same cases (`tests/unit/api/app-document.test.ts`). A refused document answers
   `validation` and changes nothing. Refuse any `schemaVersion` other than `APP_SCHEMA_VERSION`; respect
   `APP_LIMITS`. The JSON Schema (`appDocumentJsonSchema()`, also in `docs/openapi.json` as `AppDocument`) shapes a
   document but does not replace the validator (it cannot check references between blocks and collections).
2. **Versions.** Every app has a `version` the server increments on every change. `updateApp` carries the version it
   was made from: a stale one answers `conflict` and changes nothing. Keep every version (`listAppVersions`, newest
   first, with `author` `user` or `assistant`, a `summary`, `restoredFrom`). `restoreAppVersion` writes the old
   document (and title, description) as a NEW version: history is never rewritten.
3. **Removed collections.** A document that no longer declares a collection loses its records (the mock drops them
   at once; a server may keep them for a while to make an undo possible).

## Backend checklist: data and quotas

4. **Records.** Check every record against its collection with `validateAppRecord` (known fields, each value of its
   field's type, required fields set); a refusal is `validation`. Records list oldest first and are not paged: the
   quota bounds them.
5. **Quotas** (`APP_QUOTAS`): records per collection, data bytes per app (records and storage as JSON), storage keys,
   characters of one storage value. Past one, answer `quota_exceeded` (the client says "There's no room for more").
   `getApp` reports the usage (`AppUsage`); the viewer shows it to the owner.

## Backend checklist: access and sharing

6. **Who may see an app:** its owner, the people it is shared with (`listApps` with `scope: 'shared'`), and anyone
   with its live share token (`share` query on `getApp`, `listAppRecords`, `createAppRecord`). For anyone else,
   answer `not_found`: never reveal that an app exists.
7. **Who may change it:** the owner (`canEdit`): updates, versions, restore, publish, delete, deleting records and
   clearing a collection; others get `forbidden`. People who can see an app may add records (a poll, a form).
8. **Share links.** `publishApp` creates a token (once; publishing again keeps it), `unpublishApp` revokes it at
   once. The client builds the link from the token (`/apps/<id>?share=<token>`), so it follows the client's routes;
   only the owner gets the token back (`share` is null for others).
9. **Logs are content-free:** ids, codes and counts. Never log a share token, a document, a record's values or a
   prompt.
10. **`listApps` filters** by `scope` and `kind`: a client with code apps off asks for `kind: 'blocks'` and must
    never get a code app in its list.

## Backend checklist: the assistant's app tools

11. **Give the model the tools:** `appToolDefinitions()` (`src/api/contract/app-tools.ts`) answers `create_app` and
    `update_app` with their input JSON Schemas (map `inputSchema` to your provider's field).
12. **The repair loop.** For every call, run `checkAppToolInput(name, input)`. A refusal comes with `resultText` (the
    issues, one per line, paths under `document.`): answer the call with a `tool_result` part marked `isError`
    holding that text, and let the model try again, at most `APP_TOOL_MAX_ATTEMPTS` calls per reply. An accepted call
    creates the app (or a new version, author `assistant`, the tool's `summary`), answers a `tool_result` with the
    app's id and version, and the reply carries an `app` part (`appId`, `action` `created` / `updated`, `title`,
    `version`, `summary`). The mock plays exactly this in `src/api/worker/mock/app-replies.ts` (scripts in
    `src/mocks/app-replies.mock.ts`, including a refused first call).

## Backend checklist: the code-app bridge (only with code apps on)

13. **`askAppAssistant`:** only for a code app whose `permissions.ai` is true (else `forbidden`); one turn through
    your model, no conversation created, the answer as plain text; rate-limit it per app and per person.
14. **`proxyAppFetch`:** a GET the server makes for a code app, only to an origin in its `permissions.fetchOrigins`
    (exact https origin match; else `forbidden`). Resolve the host and refuse private, loopback and link-local
    addresses (SSRF); re-check every redirect the same way; send no cookies or credentials; cap the time and the
    response size; answer text only (`AppProxyFetchResult`).
15. **Storage** (`getAppStorage`, `setAppStorageItem`, a null value deletes): only with `permissions.storage`, within
    the quotas. The mock keeps one store per app; per-person stores are a backend choice (say which in your docs).

## Run code apps: the user-content origin

Code apps (capability `apps.code`, off by default) run the app's own HTML and scripts. They need a second origin.

- **Measured:** a `srcdoc` frame inherits the embedding page's CSP. Under the app's CSP (`script-src 'self'`) its
  inline scripts cannot run, so without a user-content origin code apps run only on the dev server and in the test
  runners (no CSP there); every other build shows "can't run here" instead of a frame.
- **The origin** is a separate registrable domain (`usercontent-example.net`, never a subdomain sharing cookies with
  the app). It serves the runtime page, `appRuntimePage()` (`packages/ui/src/Apps/AppCodeFrame/document.ts`), at
  `APPS_RUNTIME_PATH`, and nothing else: no cookies, no auth.
- **Its headers:** `Content-Security-Policy` with the same directives as the page's meta tag plus
  `frame-ancestors <the app's origin>` (so no other site can frame it and talk to it); `X-Content-Type-Options:
nosniff`; `Referrer-Policy: no-referrer`; `Cache-Control: no-cache`.
- **The client:** set `APPS_ORIGIN` in `config/app.config.ts` to that origin and turn on `apps.code` in
  `config/capabilities.ts`. The app's CSP then frames that origin only (`codeAppsFrameSrc()` in `config/csp.ts`; run
  `pnpm brand:sync` for the native app's CSP). The frame stays `sandbox="allow-scripts"`: an opaque origin even on
  the user-content domain, so it has no storage, cookies or DOM of anyone's.

## Tests to add

- A contract test of your server's apps API: the mock's cases (access, versions, quotas, publishing, the bridge's
  permissions) are the list to cover.
- With code apps on, the security suite must stay green: `packages/ui/src/Apps/AppCodeFrame/AppCodeFrame.browser.test.tsx`,
  and `tests/unit/api/app-csp.test.ts` for the CSP.
- An e2e check against staging that a code app's frame loads from `APPS_ORIGIN` with no CSP violation
  (`window.__app.cspViolations()`).

**Done when:** `pnpm verify` is green, and the tests above exist and pass.
