# Add a setting

Settings is a dialog (`?settings` on any URL), not a page. A feature adds its own section to it through its
manifest; it never edits `src/features/settings/`. Sections render after the account sections and before About,
sorted by `order`, and only while their feature is enabled.

## Steps

1. **Write the section** as `src/features/<id>/SettingsSection.tsx`, exporting `Component`. It renders rows only:
   the dialog draws the section heading around it.

   ```tsx
   import { useCopy } from '../../copy/index.ts';
   import { SettingRow, Switch } from '../../ui/index.ts';

   export function Component() {
     const t = useCopy();
     const [on, setOn] = useCompactCards(); // where the value lives: step 3
     return (
       <SettingRow description={t('tasks.settings.compact.description')}>
         <Switch label={t('tasks.settings.compact.label')} checked={on} onChange={setOn} />
       </SettingRow>
     );
   }
   ```

   Use the library's controls: `Switch`, `Select`, `SegmentedControl`, `RadioGroup`, `Slider`, `NumberField`.

2. **Write its copy** in `src/copy/en/<id>.ts`: the section title (no `{parameters}`: titles in a manifest must be
   plain keys), each row's label and description ([02 Voice and copy](../design-bible/02-voice-and-copy.md)).
3. **Decide where the value lives:**
   - **On this device** (layout, density, a view preference): a key in `config/storage-keys.ts` (`app.v1.<name>`),
     read and written with `readVersioned()` and `writeVersioned()` from `src/lib/storage.ts`, which never throw.
   - **On the server** (follows the user to other devices): a field on the feature's own endpoint
     ([add-an-endpoint](add-an-endpoint.md)), written with a mutation
     ([coding standards › Stability](../coding-standards.md#stability)). The core `Settings` contract belongs to
     the settings surface; do not grow it from a feature.
4. **Register it** in `src/features/<id>/feature.ts`:

   ```ts
   settingsSections: [
     {
       id: '<id>-display',
       titleKey: '<id>.settings.title',
       group: 'general',
       order: 50,
       keywords: ['settings.search.terms.<id>Display'],
       load: () => import('./SettingsSection.tsx'),
     },
   ],
   ```

   `id` is unique across features (prefix it with the feature id); it becomes the section's anchor
   `settings-<id>-display` and its address `?settings=<group>/<id>-display`. `group` is one of `SETTINGS_GROUPS`
   (`src/features/settings/settings-groups.ts`): the dialog shows one group at a time, and only that group's
   sections load, mount and run their queries. `order` sorts it within its group. `keywords` are start-up copy keys
   (`src/copy/en/core.ts`) naming the settings inside it, for the dialog's search (which never loads a section);
   `available(platform)` hides a section a platform cannot use (a desktop-only section on the web).

5. **Look at it:** `pnpm dev`, open any page with `?settings=<group>`, in both themes and on a narrow window (a phone
   starts on the list of groups).

## Tests to add

- A unit test in `tests/unit/features/<id>/` that renders the section's `Component`: each row's label, and that
  changing a control stores the value (and reads it back after a remount).
- An e2e test in `tests/e2e/shell/<id>.spec.ts`: open `?settings=<group>` (or `openSettings(page, '<group>')`), find
  the region named by the section title, flip the control, reload, and see the value kept.
- Its group: `tests/unit/settings/settings-groups.test.ts` fails while a registered section names none.

**Done when:** `pnpm verify` is green, and the tests above exist and pass.
