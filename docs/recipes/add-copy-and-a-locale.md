# Add copy, plurals and a locale

Every visible or announced string comes from the typed copy catalog (`src/copy/en/`) through `t()` (or
`useCopy()` in components). Tone, key naming and formulas: [02 Voice and copy](../design-bible/02-voice-and-copy.md).

## Add a string

1. **Find the owner module:** `src/copy/en/<owner>.ts`, where the owner is the feature id (`lab`), or a shared area
   (`ui` for the library, `shell`, `states`, `errors`). A feature's copy lives only in its own module.
2. **Add the key** in camelCase, grouped by screen area: `tasks.list.empty.title`. Reuse the standard leaf names
   (`title`, `description`, `label`, `placeholder`, `errorTitle`, `empty.title`, …).
3. **Parameters** are `{camelCase}` placeholders: `'Opened {title}'`. `t()` requires every one; `{appName}` is
   filled in for you. Never type the product's name.
4. **Use it:** `t('tasks.list.empty.title')`, or `t('tasks.opened', { title })`. Never concatenate pieces of text.
5. **Server data is not copy.** Titles, names and labels that come from the API render as given.

A new owner module (a new feature does this through `pnpm new:feature`): create `src/copy/en/<owner>.ts` in the
shape of the others (one `as const` object, like `src/copy/en/settings.ts`), then register it in `src/copy/en/index.ts` with one import above
`// @gen:copy-imports` and one entry above `// @gen:copy-modules`. Every complete language gets the same module translated
(`src/copy/de/<owner>.ts`, registered the same way in `src/copy/de/index.ts`; `pnpm feature:remove` deletes a
feature's translations with it).

**When a string loads.** `src/copy/en/index.ts` is the complete catalog (every key type-checks everywhere), but the app
starts with `src/copy/en/core.ts`: the shell, the library (`ui`), the chat, the services, and what each tab's
manifest shows before the tab opens. A tab's own module loads with the tab (its manifest's `copy`); a new tab's
goes in `index.ts` only (the generator does it). A string of a tab that the shell shows while the tab is closed (a
palette command, a settings section title, a notification kind) goes in the tab's `src/copy/en/<id>.manifest.ts`,
listed in `core.ts`; the namespace is merged back in `index.ts` (`<id>: mergeCatalog(enCore.<id>, <id>)`), so the
keys stay `<id>.…`. A shared or service module (a new owner that is not a tab) goes in `core.ts` and in the
`...enCore` of `index.ts` by being in `core.ts`. Dev and e2e builds log `copy: a tab's key read before its catalog
loaded` for a key read too early; `tests/unit/i18n/lazy-copy.test.ts` checks every manifest key is in `core.ts`.
Translations are not split: a language's catalog is one lazy chunk loaded before the first render.

## Add a plural

1. Store both forms side by side: `count: { one: '{count} task', other: '{count} tasks' }`.
2. Pick one with `pluralForm()` and pass the number through `formatCount()` (both from `src/app/shell/index.ts`):

   ```ts
   pluralForm(n) === 'one'
     ? t('tasks.count.one', { count: formatCount(n) })
     : t('tasks.count.other', { count: formatCount(n) });
   ```

Never add an "s" in code. Dates, lists and figures go through `formatDate()`, `formatList()` and `formatValue()`.

## Check for hard-coded or clipped text (pseudo-locale)

Open any page with `?pseudo` (dev and e2e builds; combine it with `?mock=empty` to drop server text): every
catalog string shows accented, about 30% longer and marked `⟦…⟧` (`src/copy/pseudo.ts`), so text without the marks
is hard-coded and layouts meet longer copy. `tests/e2e/shell/pseudo-locale.spec.ts` (part of `pnpm verify`) does
this for every page in `config/features.ts` and the settings dialog, and fails on any visible text node or
accessible-name attribute that is not from the catalog (digits, punctuation, `Intl` dates and numbers, and the
signed-in user's profile data are allowed). In a unit test, swap the catalog with
`__setCatalogForTests(pseudoCatalog(en))` and call the restore function it returns in `afterEach`.

## Add a language

The app ships several languages (`config/locales.ts`; English is the source, German is complete, Arabic is a
partial right-to-left check) with a picker in Settings and a key check in `check:static` (`pnpm check:locales`).
Every new English key needs its German translation, or `check:locales` fails: list them with
`node scripts/check-locales.ts --missing de`. Adding or removing a language, and the translator notes:
[add-a-language](add-a-language.md).

## Tests to add

- A new string: the unit or e2e test of the screen that shows it asserts it through `t()` (never a literal).
- A plural: a unit test for the `one` and the `other` count.
- New English keys: their translations in every `complete` catalog (`src/copy/de/`), or `pnpm check:locales` fails.

**Done when:** `pnpm verify` is green, and the tests above exist and pass.
