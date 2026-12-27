# Add a notification kind

A feature that raises notifications of its own declares each kind in its manifest's `notificationKinds`
(`FeatureNotificationKind` in `src/app/features/manifest.ts`). The declaration lets **the notification center**
open a notification about the feature's item: `subject` names the `NotificationSubject.kind` the feature opens, and
`open` maps that subject to a path. (The preferences matrix that also read it went with web push and server mode,
L.11.)

Two real examples:

## Steps

1. **The subject.** Pick the word for the feature's item (`task`, `mail-thread`) and keep it as a plain string
   constant in a light module of the feature: the manifest is in the start-up bundle and must not pull the contract's
   runtime in. If the contract names it too, a test pins the two together.
2. **Declare the kind** in `src/features/<id>/feature.ts`:

   ```ts
   notificationKinds: [
     {
       id: '<id>.<kind>',
       titleKey: '<id>.notifications.<kind>',
       icon: 'mail',
       subject: SUBJECT,
       open: (subject) => itemPath(subject.id),
     },
   ],
   ```

   - `id` is the preference key the server stores: prefix it with the feature id. Name the part after the dot like a
     core `NotificationKind` only when the kind is that core kind under another name.
   - `icon` (an `IconName`) names the kind; the center's icon comes from the notification's core `kind`.
   - `open` answers a path from `paths.*` or the feature's own path builders. Without `subject` and `open`, the
     notification still lists; it just opens nothing.
   - Behind a switch, spread it in: `...(CAPABILITIES.<id>.x ? { notificationKinds: […] } : {})`.

3. **Name it** in the start-up catalog, `src/copy/en/<id>.manifest.ts` (the center can show it before the tab loads).
   A tab without one creates it and adds it to `enCore` in `src/copy/en/core.ts`.
4. **What the server sends.** An `AppNotification` (`src/api/contract/notifications.ts`): a core `kind` (the
   center's icon), `title` and `body` as data, and `subject: { kind, id, parentId? }` naming the item. It arrives in
   `listNotifications` and live as a realtime `notification.created`; the desktop app shows it as an OS notification
   too, and a linked hub forwards attention to the person's phone (L.21). A link is a path of the app
   ([push and deep links](push-and-deep-links.md)).
5. **The mock.** Make the feature's mock fragment emit one with `notification.created` when the event happens.
6. **Look at it:** `pnpm dev`, trigger one and open it from the notification center.

## Tests to add

- `tests/unit/shell/notifications/subject.test.tsx` shows how a subject opens through a declared kind; add a test
  for the new kind's `open` (the path for an item, and for an item without `parentId` when it uses one).
- The feature's off-state test in `tests/unit/features/<id>/`: with the switch off, `notificationKinds` is empty.
- `tests/unit/i18n/lazy-copy.test.ts` already fails when the title is not in the start-up catalog.
- A test of the mock: the event creates a notification with the right `subject`.

**Done when:** a notification about the item opens it from the center, and `pnpm verify` is green.
