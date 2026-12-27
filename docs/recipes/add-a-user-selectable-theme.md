# Add a user-selectable theme

A theme is a saved design variant (`brand/variants/<name>.ts`, see
[experiment-with-designs](experiment-with-designs.md)) that people may pick for themselves in **Settings ›
Appearance › Theme** (capability `personalize.themes`). The brand file decides which variants are offered; the
brand plugin turns each into token overrides on `<html data-brand-theme="<name>">`, which theme-boot sets before the
first paint.

## Steps

1. **Make the variant.** Tune it in `/__gallery?tune` and download it, or copy `brand/variants/dusk.ts`. A variant is
   the main brand spread (`...base`) with its changes on top.
2. **Offer it.** Add its file name to `personalization.themes` in `brand/brand.config.ts`, in card order:

   <!-- brand-example -->

   ```ts
   personalization: {
     themes: ['dusk', 'high-contrast', 'meadow'],
   },
   ```

   Opt a theme out by taking it off the list (the variant file can stay for `pnpm brand:use`).

3. **Name it.** Add its name and one line to `personalize.themes.names` and `personalize.themes.descriptions` in
   `src/copy/en/personalize.ts`, and map its id to them in `src/app/personalize/themes.ts`. Without a name the
   card shows the file name.
4. **Check it.** `pnpm brand:check` validates every variant (schema, every contrast pair in both schemes).
   `tests/node/personalize-tokens.test.ts` runs the same checks for each selectable theme, and checks the
   high-contrast set derived from it (below).
5. **Look at it.** `/__gallery?section=personalize` shows every selectable theme in light and dark; open Settings ›
   Appearance and pick it.

## What a theme can change

At run time a theme overrides colour (every role, syntax scope, chart slot and interaction shade), shadows,
corners, the focus ring, the icon stroke and motion speed. Type, spacing, layout, breakpoints and art stay the main
brand's: fonts are loaded at build time, and the layout must not jump when someone picks a theme. To change those,
promote the variant (`pnpm brand:promote <name>`) instead.

Each theme also gets its own derived high-contrast set (`deriveHighContrast` in
`tools/vite-plugin-brand/personalize.ts`), so **High contrast** in Settings › Accessibility works with every theme.
The build fails when a theme's set cannot reach the bar (`HIGH_CONTRAST_BAR` in `config/personalize.ts`).

## Cost

Every selectable theme adds its colour overrides to the app's first stylesheet (about 1 kB compressed each, plus
its high-contrast set): it must be there before the first paint. Offer the themes people will use.

## Remove the theme picker

Set `personalize.themes` to `false` (only the main brand, no picker, stored theme choices ignored). For good: delete
`src/app/personalize/ThemeSetting.tsx`, `src/app/personalize/themes.ts` and its use in
`src/features/settings/AppearanceSection.tsx`, the `personalize.themes` copy, then `personalization.themes` in the
brand file; `ThemePicker`, `ThemeCard` and `ThemePreview` can go with `pnpm component:remove <Name>`.

## Tests to add

- `tests/node/personalize-tokens.test.ts` covers a new theme without edits (it reads the list from the brand).
- `tests/e2e/shell/personalize.spec.ts` checks that a chosen theme persists and is painted from the first frame.

**Done when:** `pnpm verify` is green, and the gallery baselines that show the theme cards are regenerated.
