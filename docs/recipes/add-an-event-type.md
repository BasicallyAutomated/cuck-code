# Add a platform event type

The event catalog is every event the platform publishes to the outside world, typed and versioned. It is ONE list,
`EVENT_CATALOG` in `src/api/contract/events.ts`, shared by the two ways out:

- **webhooks**: a webhook subscribes to event types, and the backend POSTs an `EventEnvelope` to its URL, signed;
- **plugins**: a plugin's manifest lists the events it handles, and the app forwards each one to the plugin's sandbox,
  only when the plugin also holds the event's `pluginPermission`.

`EVENT_TYPES` is the list of types in catalog order, and `EVENT_CATALOG_VERSION` (a date) names the list. Who reads
it, with no change needed for a new entry:

- the webhook dialog's event picker and a delivery's title (`eventOptionGroups()`, `eventTitle()` in
  `src/app/platform/vocabulary.ts`);
- the Developers tab's event catalog view (`src/features/developers/views/EventsView.tsx`), <!-- feature: developers -->
  by group, with each event's version, audience and sample payload; <!-- feature: developers -->
- the HTTP schema of a webhook's events and the OpenAPI enum (`eventTypeJsonSchema()`);
- the plugin manifest check (`validatePluginManifest()` in `src/api/contract/plugin-validate.ts`) and the plugin
  frame's event gate (`packages/ui/src/Plugins/PluginFrame/protocol.ts`);
- a webhook's "send a test event" (`exampleEnvelope()`, from the entry's `example`).

## Steps

1. **The payload.** Add `'<resource>.<verb>'` to `EventPayloads` with its fields: ids, never secrets; text only when
   the event is about text; `EventRef` (`{ id, title? }`) for the thing it is about.
2. **The entry.** Add a `spec({ … })` to `EVENT_CATALOG`, where it should list:
   - `key`: the copy key's last segment (`fileUploaded`);
   - `group`: one of `EVENT_GROUPS` (a new group needs its id there and its title under `platform.events.groups`);
   - `version: 1`;
   - `webhooks` and `plugins`: who may subscribe;
   - `pluginPermission`, when plugins need one to receive it (`EventPluginPermission`, which the plugin manifest's
     `PLUGIN_PERMISSIONS` must cover);
   - `example`: a fictional payload of the type.
3. **Move the version.** Set `EVENT_CATALOG_VERSION` to today's date. A new event or a new version of one moves it.
4. **Its words.** Add `title` and `description` under `platform.events.types.<key>` in `src/copy/en/platform.ts`.
5. **Plugins.** For an event with `plugins: true`, say which realtime event it comes from: an entry in
   `FROM_REALTIME` (`src/app/plugins/events.ts`), from the realtime event (`src/api/contract/realtime.ts`; add one,
   with its HTTP schema in `src/api/worker/http/realtime.ts`, when none carries it) to the payload. The plugin host
   (`PluginHost.tsx`) then forwards it to the plugins that list it and hold its permission.
6. **The backend** sends it: from a queue, signed, at the payload version each webhook was created with.
7. **OpenAPI.** Run `pnpm contract:openapi`: the event type enum in `docs/openapi.json` comes from the catalog.

## Change an event later

Adding a field never bumps anything. A change an old receiver would misread (a field removed, renamed or retyped)
raises the entry's `version` and moves `EVENT_CATALOG_VERSION`; the backend keeps sending the old version to webhooks
created with it. Never reuse a type for another meaning: add a new one.

## Tests to add

- `tests/unit/plugins/catalogs.test.ts` checks every entry: one per type, its words and group present, its plugin
  permission known, a dated catalog version, and the webhook and plugin pickers. Extend "builds a sample envelope of
  its version" if the example has something worth pinning.
- `tests/unit/plugins/manifest.test.ts`: for a plugin event with a permission, a manifest that lists it without the
  permission is refused (`missing_permission`).
- A plugin event: add its realtime source to the sources list of `tests/unit/plugins/events.test.tsx` (its coverage
  test fails until you do); the host test there proves a plugin that lists it and holds its permission receives it,
  once, and one without does not.

<!-- feature: developers -->

- `tests/unit/features/developers/views.test.tsx`: "the event catalog lists every event" covers the new entry.

<!-- /feature -->

**Done when:** the event shows in the webhook picker and the catalog view, plugins receive it if meant for them, and
`pnpm verify` is green.
