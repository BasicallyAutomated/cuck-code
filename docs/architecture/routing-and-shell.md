# Routing and the shell

The route registry (feature manifests), the shell layout, the shell essentials and the frozen shell slot API. Overview: [Architecture](README.md).

## Routing and the shell

### Route registry (feature manifests)

Tabs are features. Each feature folder has `src/features/<id>/feature.ts` exporting
`feature = defineFeature({ … })` (type: `FeatureManifest`, `src/app/features/manifest.ts`):

- `id` — the folder name and the id of its main route (a key of `ROUTE_SEGMENTS`).
- `routes` — `{ id, titleKey, load, optionalParam?, devOnly? }`. The first is the main route; the URL segment is
  `ROUTE_SEGMENTS[id]` in `src/app/route-paths.ts`.
- `nav?` — `{ icon, titleKey, navPriority, end?, badge?, shown?, notShown? }`. `end` pins the tab to the rail's bottom (the Lab
  does); `badge` (`defineNavBadge`) puts a count on the destination, read from the feature's own query and refreshed
  by realtime (Mail's unread count): [add-a-nav-badge](../recipes/add-a-nav-badge.md). `shown(access)` offers the tab
  to some people only (Machines: `adminsOnly`, `src/app/shell/account/admins-only.ts`): anyone else has no entry, no
  palette command of the feature and the not-found page at its pages (AppShell's PageGate); unknown access: not shown.
  `notShown` (`{ when, icon, headingKey, descriptionKey, back }`) is what its pages say instead to someone turned away
  who was offered them before (Machines: once someone's last machine is unassigned).
- `settingsSections?` — `{ id, titleKey, group, order, keywords?, available?, shown?, load }`. Each shows in its
  `group` of the settings dialog (`SETTINGS_GROUPS`, `src/features/settings/settings-groups.ts`; none: Advanced),
  sorted by `order`. Only the open group mounts, loads and fetches; `keywords` feed the dialog's search;
  `available(platform)` hides a desktop-only section elsewhere; `shown(access)` one only some people are offered.
- `commands?` — `{ id, titleKey, icon, keywordsKey?, action: { kind: 'navigate', to } }`. Every nav feature also gets
  a derived "Go to <title>" command.
- `search?` — a search source for the command palette (`FeatureSearchSource`: asked after a pause, aborted on
  change).
- `notificationKinds?` — type only for now.
- `overlays?` — app-wide layers (`FeatureOverlay`: `{ id, load }` resolving to `{ Overlay }`): lazy-loaded once the
  shell is idle (`src/app/shell/FeatureOverlays.tsx`) and rendered after the pages for the session, so they survive
  navigation (the chat's calls). Gate the list on the capability in the manifest.

`config/features.ts` holds three settings:

- `FEATURES`, the ordered list of enabled ids (order = nav order);
- `DEFAULT_FEATURE`, where `/` lands;
- `COMPACT_NAV_MAX_TABS`.

`src/app/features/manifests.ts` maps every id to its manifest (`FEATURE_REGISTRY`, dependency-light);
`src/app/features/registry.ts` applies `config/features.ts` to it.

`deriveFeatures()` in `src/app/features/derive.ts` builds the following. It is pure, and the enabled list is a
parameter:

- the routes for `src/app/router.tsx`;
- the nav entries for `PrimaryNav`;
- the settings sections for `SettingsDialog`;
- the commands;
- the overlays;
- the default route.

The tests derive their matrices from the same list: `tests/unit/shell/*` from the manifests, `tests/e2e/shell/support.ts`
from `config/features.ts` (`NAV_ORDER`, `featureEnabled()`, and `SAMPLE_PAGE`/`SAMPLE_PAGES`, the pages shell specs use
when any page will do). A feature's own tests live in `tests/unit/features/<id>/` and `tests/e2e/shell/<id>.spec.ts`
(states matrix: `describeRouteStates` in `tests/e2e/shell/route-states.ts`) and skip themselves when it is disabled,
so disabling or removing a feature never breaks another spec.

**Generators** (`scripts/gen/`, see [AGENTS.md](../../AGENTS.md)) do every registration at `// @gen:<name>` anchor
comments, print what they touched, refuse to overwrite, and change nothing when a check fails:

- **To add a tab:** `pnpm new:feature <id>` (options: `--title "Tasks"`, `--icon <IconName>`, `--no-nav`, `--no-api`,
  `--priority <n>`, `--after <featureId>`). It adds the `ROUTE_SEGMENTS` key, the `shell.routes.<id>` title, the
  copy module, the manifest line and the `FEATURES` entry (at the end, or right after `--after`); the folder
  (`feature.ts` with `navPriority` = `--priority`, default 10; `route.tsx`, `<Id>Page.tsx` with an h1 and a
  four-state `StateView` over a `useQuery`, `use-<id>.ts`, a CSS module); a GET endpoint in the four API fragments
  with their aggregator lines and the endpoint row in [api-contract.md](../api-contract.md); and the unit and e2e tests.
- **To remove a tab:** `pnpm feature:remove <id>` deletes all of that again, for generated and hand-written features
  alike, plus its size and vitals budgets, its capability group (keyed by its id or tagged `@feature <id>`) and its
  tagged doc passages (`<!-- feature: <id> -->`, [remove-a-tab](../recipes/remove-a-tab.md)); its tab icon stays
  (library vocabulary). It refuses `settings` (core), and `chat`
  unless `--force` (which keeps chat's API, route segment and copy: core code uses them). Before writing, it checks
  that no remaining code imports a deleted file or names the feature's route, copy or API, and lists the lines
  instead of breaking the tree.
- **To add a UI component:** `pnpm new:component <Name> --category <c> [--section <name>] [--dir <Sub>] [--no-css]`.
  `--category` (actions, forms, overlays, feedback, layout, data, chat) picks the props region in `packages/ui/src/types.ts`
  and the default gallery section; `--section` of an existing section implies it. `--section` targets an existing
  section (its `data-gallery-section` name) or creates one: `sections/<name>.tsx`, its line in `GalleryPage.tsx`,
  its `SECTIONS` entry in `tests/e2e/gallery/gallery.spec.ts` and a `gallery.<name>` copy block with its `title`.
  The specimen's copy goes inside the section's copy block (`gallery.<block>.<name>`); a taken key gets a `Specimen`
  suffix instead of an error. `--dir Chat` puts the component in `packages/chat-ui/src/<Name>/`. It prints the host command
  that regenerates that section's baselines: the screenshot tests are titled `screenshot: <name> section`, one per
  section and theme, so `-g "screenshot: <name> section"` matches exactly one section.
- **To remove a UI component:** `pnpm component:remove <Name>` finds it through its `packages/ui/src/index.ts` export (any
  sub-folder), removes its props, export, every specimen that renders it in any section, the specimen copy nothing
  else uses, and a section `new:component` created once it is empty (with its baselines).
- **To move a workbench module:** `pnpm workbench:place <module> <placement>` rewrites its line in
  `config/workbench.ts` and the design bible's table of modules; old addresses redirect
  ([add-a-workbench-module › Move a module](../recipes/add-a-workbench-module.md#move-a-module)). `feature:remove`
  drops the removed feature's modules, and removing `lab` or `admin` sends the modules placed there to their
  owners' pages.
- `pnpm check:generators` (CI, static job) proves the loop in throwaway copies: generate a feature (`--after`,
  `--priority`), an endpoint and three components (`--category`; `--dir Chat --section <new> --no-css`;
  `--section inputs`) and a workbench module move, all gates; remove them (the tree must be byte-identical to before). Then it removes every
  feature in `config/features.ts` except chat and settings, each alone and all but one together, in parallel
  (typecheck, ESLint, Stylelint, Prettier), and runs the unit tests on the "all but one" copy. About 2.5 minutes.

- **To hide a tab:** delete its id from `FEATURES`. Its route, nav item, settings sections and commands disappear.
  If it was `DEFAULT_FEATURE`, `/` lands on the first enabled nav feature.
- **To reorder tabs:** reorder `FEATURES`. `navPriority` (higher = more important) only decides which tabs keep a
  slot in the compact bottom bar. With more than `COMPACT_NAV_MAX_TABS` features, the bar shows that many minus one,
  plus a "More" tab. "More" opens a bottom sheet (`Dialog presentation="sheet"`) with the rest; while the current page
  is one of them, "More" shows as the current tab (`aria-current="true"`). The rail always lists every tab, and it
  scrolls.
- **Core routes are not features.** These are `CORE_ROUTES` in `src/app/routes.ts`: the `/settings` redirect and
  `/__gallery` (dev surfaces only). The `/` redirect and NotFound are core too.

**Anchors.** Every file a generator (or an agent following a recipe) inserts into has a `@gen:<name>` comment; new
entries go right above it, in the order they were added:

| File                                                   | Anchors                                                                            |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------- |
| `config/features.ts`                                   | none: `FEATURES` is edited as an array (`--after`)                                 |
| `config/capabilities.ts`                               | `capabilities`                                                                     |
| `src/app/route-paths.ts`                               | `route-segments`                                                                   |
| `src/app/features/manifests.ts`                        | `feature-imports`, `feature-registry`                                              |
| `src/copy/en/index.ts`, `shell.ts`                     | `copy-imports`, `copy-modules`; `route-titles`                                     |
| `src/copy/en/ui.ts`                                    | `ui-copy` (a component's block), `ui-copy:chat` (inside `ui.chat`)                 |
| `src/copy/en/gallery.ts`                               | `gallery-copy`, `gallery-copy:<section>` (in each section block), `section-titles` |
| `packages/ui/src/types.ts`, `packages/ui/src/index.ts` | `props:<category>`; `ui-exports`                                                   |
| `packages/ui/src/Icon/names.ts`, `registry.ts`         | `icon-names`; `icon-imports`, `icon-glyphs`, `brand-glyphs`, `directional-icons`   |
| `src/features/dev-gallery/GalleryPage.tsx`             | `section-imports`, `sections`                                                      |
| `src/features/dev-gallery/sections/*.tsx`              | `specimens:<section>` (one per `GallerySection`)                                   |
| `tests/e2e/gallery/gallery.spec.ts`                    | `gallery-sections`                                                                 |
| `tests/setup/browser-deps.ts`                          | `browser-deps-base-ui` (`pnpm test` fails on an unlisted `@base-ui/react/*`)       |
| API aggregators and fragments                          | see [api-contract](../api-contract.md) (`new:endpoint`)                            |
| `src/api/worker/mock/fragments.ts`                     | `mock-imports`, `mock-handlers` (a lazy fragment line each)                        |
| `src/api/worker/http/routes.ts`                        | `http-imports`, `http-routes` (a lazy fragment line each)                          |

Current routes:

- `/chat` and `/chat/:conversationId`;

- `/lab/<module>` (the AI workbench: one section per workbench module placed in the Lab). <!-- feature: lab -->

`/` redirects to the default route (chat). Anything else renders NotFound. There are no sign-in pages: the app has
one person and no accounts, so the root is the shell (the auth pages went with server mode, L.11).

- **Settings is a dialog, not a page.** It is a core surface; `src/features/settings/feature.ts` is its entry file.
  - **Opening it:** the signed-in user's picture opens it by adding `?settings` (`SETTINGS_PARAM`) to the current URL.
    The picture sits at the rail's foot on medium/expanded and at the page header's end on compact
    (`src/app/shell/account/`).
  - **URL behaviour:** because it is a URL param, a link or reload reopens it and Back closes it
    (`src/app/shell/settings-dialog.ts`).
  - **Mounting:** the shell mounts it lazily (`SettingsHost`). Opening the profile menu prefetches its chunk
    (`prefetchSettingsDialog`), and a loaded chunk is mounted directly rather than through React.lazy, which would
    suspend once and hold the reveal for up to 300 ms.
  - **`/settings`:** only redirects to `paths.settingsDialog()`.

<!-- feature: lab -->

- The Lab hosts workbench modules (`src/app/workbench`): each feature contributes its own (the lab feature's are
  `LAB_MODULES` in `src/features/lab/modules.ts`), and `config/workbench.ts` places each one.
  - The Lab's navigation groups are `WORKBENCH_GROUPS` (`src/app/workbench/groups.ts`); a group shows only with modules.
  - Add one: [add-a-workbench-module](../recipes/add-a-workbench-module.md); move one: `pnpm workbench:place`.

<!-- /feature -->

- Never write a route path as a literal. Use `paths.route(id)`, `paths.conversation(id)` or `paths.home()` (lint:
  `local/no-route-literals`). Renaming a route is one edit in `route-paths.ts`.
- `src/app/router.tsx` builds a react-router 8 data router (`createBrowserRouter`). It uses browser history on the
  web and in Tauri.
  - The layout nests root `AppShell` (+ `AppErrorBoundary`), then a pathless page layout (+ `PageErrorBoundary`,
    `HydrateFallback`), then one object-form lazy route per feature or core route.
  - A failed lazy import renders the page error boundary instead of a blank page.
- Every page route carries a static `handle` `{ pageId, titleKey }`. The shell therefore knows the current page
  (nav highlight, RouteFocus, document title) before the lazy module loads.

### Shell layout

`AppShell` renders the skip link, the primary navigation (a `<nav>` of `NavItem` links, never tabs; a rail on
medium/expanded, bottom tabs on compact), an optional sidebar, and the `<main>` landmark. On expanded the sidebar
is a column that toggles in one step; on medium/compact it is a modal drawer (`Dialog`) that overlays `<main>`,
so the main content's width never changes.

- **The screen**: the frame is fixed to the viewport (`inset: 0`, never a 100dvh box in the document's flow) and
  marked `data-app-frame`; while it is drawn the document never scrolls (`packages/ui/src/styles/base.css`), so a
  phone never drags the page up to dead space below it (2026-11-30). Only the regions inside scroll.
  While the on-screen keyboard is up (iOS Safari shrinks only the visual viewport) the frame is what the screen
  shows above it (`src/app/shell/keyboard-frame.ts`: the visual viewport's top and height, never while pinch-zoomed),
  so the composer and every field at the bottom sit right above the keyboard; when the frame changes size, a focused
  field it no longer holds is scrolled back into it (a page whose `dvh` floor is taller than what the keyboard leaves).
  Proof: `tests/e2e/chat/viewport.spec.ts`, `tests/e2e/shell/code.phone.spec.ts` (a `visualViewport` model, `tests/e2e/keyboard.ts`).

- **RouteFocus**: when the matched page id changes (not on a param or search change, never on the first page of the
  session), `<main>` scrolls to the top and focus moves to the page's `<h1 tabIndex=-1>`.
- **Title**: `{page} – {app name}` in browsers; native windows keep the app name.
- Native builds (not `tauri dev`) suppress the webview's context menu. On Linux it is suppressed everywhere (WebKitGTK's
  is an empty strip in a release build) and `NativeTextMenu` gives text fields, editors and selected text Cut / Copy /
  Paste / Select all; on Windows and macOS the webview's own stays on editable fields and selections. The app's own
  ContextMenus open as before, and a ContextMenu with nothing to act on never shows.

### Shell essentials (capabilities)

Each is optional, behind its switch in `config/capabilities.ts`; `src/app/shell/essentials.tsx` mounts them.

- **Auth** is gone (L.11): the app has one fixed person, so there is no sign-in, no `AuthGuard` and no auth layout
  route; the session is the `['session']` query the engine answers for that person.
- **Command palette** (`commandPalette.enabled`; `src/app/shell/command-palette`). Mod+K (shortcut registry), the
  rail's Search NavAction or the compact header's search button opens the library `CommandPalette` (its own lazy
  chunk): "Go to" and declared commands from `APP_FEATURES.commands`, the shell's actions, and one group per search
  source (manifest `search` plus the shell's conversations source, asked after a pause, aborted on change). "?" opens
  the keyboard-shortcuts help, which lists the registry's labelled shortcuts (`ShortcutDefinition.label`).
- **Notification center** (`notifications.center`, `notifications.osNotifications`; `src/app/shell/notifications`).
  A bell with the unread count (`GET /v1/notifications/count`) in the rail's foot (Popover) and the compact header
  (bottom Sheet), listing the newest page with `NotificationList`; marking read is optimistic; `notification.created`
  updates the cache live. System notifications go through `Platform.notifications`, only after the user turned them
  on in a settings section the shell contributes (`src/app/shell/settings-sections.ts`), and only while the app is
  hidden.

### Shell slot API (frozen)

Exported from `src/app/shell/index.ts`; pages and the chat feature depend on it.

| Export             | Contract                                                                                                                                                                                                                                                                                                     |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `ShellSidebar`     | `{ label: CopyText; children }` — registers sidebar content for the current page. The content is portalled into **one** host element that the shell moves between the column and the drawer, so it is never remounted (scroll, focus and state survive layout changes). Renders nothing outside an AppShell. |
| `ShellHeader`      | `{ title: CopyText; actions?; back?: { to; label } }` — the page header with the `<h1 tabIndex=-1>`, page actions, the sidebar toggle (column toggle on expanded, drawer trigger elsewhere) and a back control shown only on compact. Render it in every state.                                              |
| `ShellPage`        | `ShellHeader` props + `children` — a page that scrolls as a whole, in one keyboard-scrollable region named after the page. Pages with their own scroller (the chat timeline) use `ShellHeader` directly.                                                                                                     |
| `useShellLayout()` | `{ layout, sidebarOpen, openSidebar, closeSidebar }`; outside an AppShell it still reports the live layout class.                                                                                                                                                                                            |

Page building blocks from the same module: `CollectionPage` (+ `COLLECTION_PAGE_SIZE` = 24), `toAsyncState`,
`toApiErrorBody`, `formatCount` / `formatDate` / `formatList` / `pluralForm`, `useShortcutRegistry`.
