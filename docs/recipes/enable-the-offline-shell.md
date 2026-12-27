# Enable the offline shell

With the offline shell, the web app opens without a network: a service worker (`/sw.js`) keeps the app's own files
and serves them when the network is gone. Data still needs the server (pages show their error state with Retry);
what works offline is the app itself — the shell, the navigation, the default tab, every tab already opened once.

It is **off by default**, because a service worker outlives the deploy that installed it: turn it on when you mean
to ship it, and keep the caching headers ([deploy-web › Caching](../deploy-web.md#3-caching)) exactly as generated.
The Tauri app never uses it (its files are on disk).

## What it does

- **Precache** (on install): what `index.html` loads (the entry, its styles, the theme-boot and route-preload
  scripts, the preloaded fonts, the icons, the web manifest), the workers, and the default tab's chunks. The build
  writes the list into `sw.js` (`tools/vite-plugin-service-worker`), so every deploy that changes a file is a new
  `sw.js`.
- **Navigations:** the network first; offline, the `index.html` of the cached version.
- **Hashed `/assets/*`:** the cache first; a file missing from it is fetched once and kept (a tab opened online
  opens offline later).
- **Never cached:** API calls, other origins, anything but GET. The rules are `src/platform/service-worker/shell-cache.ts`.
- **Updates:** when a new deploy has installed while the app is open, a toast says "A new version is ready" with
  **Reload** (copy `shell.update.ready`, `shell.update.reload`). Nothing changes until the user chooses it.

## Steps

1. **Turn it on:** set `offline.shellCache` to `true` in `config/capabilities.ts`.
2. **Check the headers of your host** ([deploy-web](../deploy-web.md)): `sw.js` and `index.html` must be
   `no-cache` (the generated `_headers` and nginx blocks do it). A `sw.js` cached by a CDN delays every update by
   the CDN's TTL.
3. **Build and try it:** `pnpm build:web && pnpm exec vite preview --mode web`, open the app, then reload with the
   network off (the browser's network panel, "Offline"): the shell renders. In the application panel, the service
   worker for `/` is `activated` and the cache storage holds one `app-shell-<version>` cache.
4. **Try an update:** change anything, build again, and reload the open tab once (the browser checks `sw.js` on
   navigation and when the tab returns to view): the toast offers Reload.

In dev and e2e builds `?shellCache` turns it on for one page load whatever the switch says (`pnpm build:e2e &&
pnpm preview`, then open `/?shellCache`); the dev server (`pnpm dev`) has no `sw.js`.

## Turn it off again

Set the switch back to `false`. The build then has no `sw.js`, and the app unregisters the worker it finds and
deletes the `app-shell-` caches on its next load (`unregisterShellCache`), so users who had it are cleaned up by
the next deploy. Do not delete `src/platform/service-worker/register.ts` in the same release: it is what removes it.

## Remove it

After a release with the switch off has been live long enough for returning users to load it: delete
`src/platform/service-worker/`, `src/app/offline/`, `tools/vite-plugin-service-worker/`, its plugin in `vite.config.ts`,
its start in `src/app/startup.ts`, `ShellUpdatePrompt` in `src/app/shell/essentials.tsx`, the `shell.update` copy,
`/sw.js` in `config/web-cache.ts`, `tests/unit/platform/service-worker.test.ts`,
`tests/unit/shell/shell-update-prompt.test.tsx` and `tests/e2e/shell/offline-shell.spec.ts`, then the `offline`
group of `config/capabilities.ts`.

## Tests to add

Nothing for turning it on: `tests/e2e/shell/offline-shell.spec.ts` registers it, goes offline, reloads and checks the
shell renders, and checks that a load without it unregisters it. Change a rule in `strategy.ts`, and change its test
in `tests/unit/platform/service-worker.test.ts` with it.

**Done when:** `pnpm verify` is green.
