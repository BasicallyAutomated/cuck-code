# Rebrand

The whole brand (name, identity, colours, type, spacing, motion, icons) is **one file**: `brand/brand.config.ts`.
The full guide is [docs/rebranding.md](../rebranding.md); read it before you start. In short:

1. Edit `brand/brand.config.ts`. Set a fresh `app.identifier` and `app.windows.upgradeCode` before the first
   release ([sticky identity](../rebranding.md#sticky-identity)). Replace the desktop updater's public key and feed
   (`plugins.updater` in `src-tauri/tauri.conf.json`) with your own, or empty `pubkey`: with this project's, your
   app would install this project's releases ([ship-desktop-updates](ship-desktop-updates.md#the-key)).
2. **A new accent:** change `color.accent`, then retint `accentSubtle` (its pale or deep tint, per scheme) and
   decide on `focusRing`. The colours that echo the accent by design name it instead of repeating it
   (`syntax.keyword`, `syntax.section` and `chart['1']` are `'accent'`), so they follow on their own; write a
   `{ light, dark }` pair there only to break the link ([echoes](../rebranding.md#contrast-policy)).
   `pnpm brand:check` warns when `accentSubtle` is still on the old accent's hue.
3. Run `pnpm brand:sync` (regenerates every brand-derived file), then `pnpm brand:check` (contrast, drift and
   leftover brand strings). Each finding ends with `fix:` and how to fix it. Two that a rebrand usually hits:
   - **The new name is already in the mock data** (a made-up "Harbor Support" workspace in `src/mocks/`): the
     audit cannot tell it from a leak. Rename the mock's invented name to another one; never exempt it.
   - **Custom art keeps its old colours** (`assets.iconSvg`, `logoSvg`, `logoDarkSvg` in `brand/assets/`): the
     audit warns when an art file uses a colour that is no longer in the palette. Either update the art to the new
     palette, or remove the `assets` entries to use the generated mark, which is drawn in the brand's colours
     ([icons](../rebranding.md#icons)).
4. Look at `/__gallery` in both themes and every layout (`pnpm dev`).
5. **New art:** replace `brand/assets/icon.svg`, `logo.svg` and `logo-dark.svg` in palette colours only, decide where
   the mark replaces the wordmark's O (`wordmark.eyeO`: `'large'`, `'always'` or `'never'`;
   [the wordmark](../rebranding.md#the-wordmark)) and its weight (`typography.weight.heavy`), and remove any font
   package the brand no longer names (`pnpm remove`, then `pnpm licenses:gen`). The brand glyphs' thread, the
   mark's iris (the watcher's pupil) and the wordmark's second word all take `color.motif`.
6. **New pen:** redraw the brand glyphs (`packages/ui/src/Icon/glyphs/drawings.ts`, then `pnpm check:icons`), the
   spot illustrations (`packages/ui/src/Illustration/spots.ts`) and the live mark that watches (the mark beside
   replies, and the working indicator: `packages/ui/src/TagEye/art.tsx`, with its motion in `art.module.css`); or set
   `icon.glyphs: 'base'` for the base set.
7. If the brand's motifs change, rewrite the logo and illustration parts of
   [07 Graphics](../design-bible/07-graphics.md) too.
8. Commit the brand file with everything `pnpm brand:sync` changed.

Renaming a tab ("Chat" → "Inbox") is copy, not brand: change its title under `routes` in `src/copy/en/shell.ts`
(and the page's own words in its copy module). Renaming its URL is one edit of `ROUTE_SEGMENTS` in
`src/app/route-paths.ts`.

**The command line:** set the brand's `terminal` tones (dark, light and unknown backgrounds;
[the terminal](../rebranding.md#the-terminal)), and if the mark changes, its text form and the other signs in
`packages/cli/src/terminal/glyphs.ts` (one table, with its ASCII twin), then run the CLI's tests (`pnpm --filter
@cuckcode/cli test`, through `heavy`).

## Tests to add

None. `pnpm check:rebrand` (part of `pnpm verify`) runs a fixture brand end to end. Regenerate the gallery
baselines only if the default brand's look changed on purpose (a new accent does change it).

**Done when:** `pnpm verify` is green.
