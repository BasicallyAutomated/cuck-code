# Add a language

The app ships English (the source), German (complete) and Arabic (partial, dev and e2e builds only: the
right-to-left check). `config/locales.ts` lists them; each has a catalog folder in `src/copy/<id>/`. Which one
shows is decided once per page load (`src/copy/locale.ts`): the user's choice in Settings › Language (capability
`i18n.languagePicker`), else the first of the system's languages the app ships, else English. A choice reloads the
app, so every `Intl` formatter, cached render and lazy chunk starts again in the new language.

This recipe is for whoever adds a language: a developer and a translator.

## Steps

1. **List it** above the `// @gen:locales` anchor in `config/locales.ts`:
   `{ id: 'fr', tag: 'fr-FR', dir: 'ltr', status: 'partial' }`. `id` is the folder name and the stored choice;
   `tag` is what `Intl` and `<html lang>` get (the region decides date and number formats); `dir: 'rtl'` mirrors
   the layout. Start `partial` (missing keys show in English); add `devOnly: true` while it is not ready for users.
2. **Load it lazily:** one line above `// @gen:catalog-loaders` in `src/copy/catalogs.ts`:
   `fr: () => import('./fr/index.ts').then((module) => module.fr)`. The compiler fails while a listed language
   has no loader.
3. **Name it:** its endonym (the name in its own language, "Français") under `platform.language.names` in
   `src/copy/en/platform.ts` and in every other catalog's `platform.ts` (the same word in all of them).
4. **Create the catalog:** `src/copy/<id>/index.ts` in the shape of `src/copy/de/index.ts`, one module per English
   module (`src/copy/<id>/chat.ts` mirrors `src/copy/en/chat.ts`), each typed
   `as const satisfies Translation<typeof source>`. A misspelled or retired key is then a type error. The dev-only
   `gallery` module is never translated (`UNTRANSLATED_MODULES`).
5. **Emoji names (optional):** `src/copy/<id>/emoji.ts` like `src/copy/de/emoji.ts` (the same glyphs in the same
   order), and its line above `// @gen:emoji-loaders` in `src/copy/emoji.ts`. Without it the picker's names are
   English.
6. **Translate** (next section), then run `node scripts/check-locales.ts --missing fr`: every key still missing,
   with the English text. When none is, set `status: 'complete'`.
7. **Look at it:** `pnpm dev`, Settings › Language › your language. Check the longest screens (settings, the
   plans dialog, the chat composer with a limit notice) on a phone width, and with `dir: 'rtl'` the gallery.

## Translator notes

- **Keep every `{parameter}`** exactly as written, in the place the language needs it: `'Opened {title}'` →
  `'{title} geöffnet'`. `pnpm check:locales` fails on a dropped, renamed or added one. `{appName}` is the
  product's name; never translate it.
- **Plurals:** a key with `one` and `other` needs both. The app picks `one` for counts the language calls "one"
  (`Intl.PluralRules`) and `other` for everything else; a language with more forms writes `other` so it reads for
  any count (docs/recipes/add-copy-and-a-locale.md › Add a plural).
- **Tone:** [02 Voice and copy](../design-bible/02-voice-and-copy.md) applies in every language: short, plain,
  the action first. Pick one form of address and keep it (German uses "Sie").
- **Keyboard keys:** `ui.kbd.keys.*` are what keycaps say on that language's keyboards ("Strg", "Umschalt").
- **Endonyms and brand names** (card brands under `ui.paymentMethod.brands`) stay as their owners write them.
- **Server text is not copy:** plan names, conversation titles and people's names come from the server as they are.
- **Length:** German runs about 30 % longer than English; layouts must wrap, never clip. `?pseudo` shows the same
  stress in any build ([add-copy-and-a-locale](add-copy-and-a-locale.md)).

## Keep a language complete

Every new English key fails `pnpm check:locales` (part of `check:static`) for a `complete` language until it is
translated: `node scripts/check-locales.ts --missing de` lists them with the English text. A team that cannot
translate at once sets the language `partial` meanwhile (missing keys then show in English) and says so to users.

## Remove a language

Delete `src/copy/<id>/`, its entry in `config/locales.ts`, its loader line in `src/copy/catalogs.ts` (and in
`src/copy/emoji.ts`), and its `platform.language.names.<id>` in every catalog. A stored choice of it falls back to
the system's languages. One language only: list just `en`, and set `i18n.languagePicker` to `false`.

## Tests to add

- `tests/unit/i18n/locale.test.ts`: a parity check for the new catalog (`compareCatalogs` with no errors, and no
  missing keys once it is complete).
- `tests/e2e/shell/locale.spec.ts`: a run in the new language when its layout differs (right to left, a script
  with taller glyphs).

**Done when:** `pnpm verify` is green, and the tests above exist and pass.
