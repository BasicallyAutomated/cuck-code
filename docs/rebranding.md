# Rebranding

Everything that identifies the product — name, identifier, publisher, descriptions, colors, typography, spacing,
motion, layout, breakpoints, icons, window titles, installer and package names — comes from **one file**:
`brand/brand.config.ts`. This page walks through a rebrand, lists what is generated from that file, and explains
the rules the brand must satisfy.

How each token, role and motif is meant to be used lives in the [design bible](design-bible/00-README.md).

## Step by step

1. **Edit `brand/brand.config.ts`.** It is plain data built with `defineBrand()` and must stay erasable TypeScript
   (Node imports it directly; no enums, no runtime logic, relative `.ts` imports only). The type in
   `brand/types.ts` documents every field.
2. **Set a fresh identity** (see [sticky identity](#sticky-identity)): your own `app.identifier` and a newly
   generated `app.windows.upgradeCode` (any v4 UUID). Never ship with the values this skeleton came with.
3. **Regenerate** the brand-derived files:

   ```sh
   pnpm brand:sync
   ```

4. **Check** the result. This prints the contrast table, fails on any generated file that does not match the
   brand, and fails on any brand literal (old or new) found outside the allowed files:

   ```sh
   pnpm brand:check
   ```

5. **Look at it**: `pnpm dev`, then open `/__gallery` (every component in both themes and every layout) and the
   app's routes; `pnpm tauri:dev` for the native window (its title, background and icon come from the brand).
   The gallery's [Brand sections](#seeing-the-brand-the-gallerys-brand-sections) show the new brand itself: every
   colour role in light and dark with its contrast, the type, space, shape and motion scales, and the logo.
6. **Commit** the brand file together with everything `brand:sync` changed. CI runs `pnpm brand:check`, so a
   forgotten sync fails the build.

The Vite plugin validates the brand too: schema errors and contrast misses keep `pnpm dev` from starting and fail
every build, with a list of problems; warnings are printed.

### Example

The default identity, and a rebrand of it (`app` section only; colors, fonts and the rest follow the same pattern):

<!-- brand-example -->

```ts
// before (the skeleton's placeholder identity)
app: {
  name: 'ChatApp',
  identifier: 'com.example.chatapp',
  publisher: 'Example Org',
  copyright: 'Copyright © 2026 Example Org',
  category: 'Productivity',
  description: { short: 'A desktop chat client.', long: 'A fast, accessible desktop chat client.' },
  homepage: 'https://example.com',
  locale: 'en',
  windows: { upgradeCode: '5c3f8a2e-6d1b-4f7a-9c0e-2b8d4e6f1a37' },
},

// after
app: {
  name: 'Acme Relay',
  identifier: 'com.acme.relay',
  publisher: 'Acme Inc.',
  copyright: 'Copyright © 2026 Acme Inc.',
  category: 'Productivity',
  description: { short: 'Chat with Acme’s assistant.', long: 'Acme’s assistant, on your desktop and in the browser.' },
  homepage: 'https://acme.example',
  locale: 'en-US',
  windows: { upgradeCode: '<a freshly generated v4 UUID>' }, // e.g. node -p "crypto.randomUUID()"
},
```

From `name: 'Acme Relay'` the tooling derives the slug `acme-relay` (binary name, Debian/RPM package name,
`StartupWMClass`) and every artifact name; you never type those anywhere. Installer files keep the name itself, as
tauri-bundler writes them: `Acme Relay_1.0.0_amd64.deb` holds the package `acme-relay`.

### Using a brand file elsewhere

`BRAND_FILE=path/to/brand.ts` replaces the brand for every consumer at once — Vite (through the `#brand` import),
`brand:sync`, `brand:env`, `brand:check`, the lint plugins and the tests. A brand file outside `brand/` keeps its art
and local fonts in an `assets/` directory next to it. `tests/fixtures/brands/rebrand.ts` is a complete second brand
(different identity, palette, scales and system fonts) used by the tests; it is a good template.

## Experimenting with designs

You can try a new look without touching code or tests. The loop:

1. **Tune.** `pnpm dev`, then open `/__gallery?tune` (or the LAN preview, port 4181). A panel opens beside the
   gallery (from the bottom on a phone). It has colour pickers for every opaque colour role in both schemes (the
   Light and Dark tabs also switch the preview), the body and heading font (only the families the brand already
   loads), and sliders for text size and size contrast, spacing, corner size, the corner of each part (buttons,
   fields, panels…), shadow strength, motion speed and icon stroke, plus the brand-glyph switch. Every change
   repaints the page at once. The panel's **Contrast check** runs the same pairs `pnpm brand:check` does, against
   the tuned values, and lists the failing ones (pair, ratio, minimum). Your values last for the browser tab
   (sessionStorage). **Reset** goes back to the brand as built. Nothing is written to disk.
2. **Keep it.** **Copy as config** copies the changed fields as a brand-config fragment, ready to paste over the
   same fields in `brand/brand.config.ts`. **Download as variant** saves a complete `<name>.ts` (the name comes from
   the panel's Variant name field). Move that file into `brand/variants/`. A variant is the main brand spread
   (`...base`) with only your changes on top, so it follows every later change to the fields it does not touch.
3. **Compare.** `pnpm brand:variants` lists the saved variants with their contrast summary. `pnpm brand:use <name>`
   previews one in the dev server: a running `pnpm dev`, including the LAN preview unit, restarts itself on the
   variant within a second, so reload the page. `pnpm brand:use --reset` goes back to the main brand. The choice
   lives in `brand/.active-variant`, which is not committed. Only the dev server reads it: builds, tests,
   `brand:sync` and `brand:check` always use `brand/brand.config.ts`, and `BRAND_FILE` wins over it.
4. **Adopt.** `pnpm brand:promote <name>` writes the variant's values into `brand/brand.config.ts` as an edit of
   the file: comments and layout stay, and only the changed values are rewritten. It runs `brand:sync` after.
   `--dry-run` prints the changes and writes nothing.
5. **Check.** `pnpm verify`. The visual baselines change with the brand: review the new screenshots, then
   regenerate them (the gallery spec's `--update-snapshots` command, as `pnpm new:component` prints it).

The repo ships two examples: `brand/variants/dusk.ts` (the same look in warm stone greys, with softer shades and
slower motion, still passing) and `brand/variants/high-contrast.ts` (accessibility first: black on white, edges that
hold 3:1, a 3px focus ring, heavier icons).

**What the checks refuse, honestly:**

- `pnpm brand:check`, and so CI, validates every variant the way the dev server would: schema, every contrast pair
  in both schemes (including the hover and pressed shades), fonts and art. A variant that fails stops CI even if
  nobody previews it. Fix it, or delete it.
- The contrast policy is strict on purpose. Softening the inks quickly reaches `fgSubtle` on a pressed message
  bubble or a sunken surface, and a vivid accent often fails as text on the page or under `accentFg`. A pale
  colour you like may simply not be usable for text. Lowering `derive.hoverMix`/`activeMix` helps the
  interaction-shade pairs.
- `brand:promote` and `brand:use` refuse a variant that would fail `brand:check`. `brand:promote` also refuses a
  variant that drops a field, or that changes the sticky identity (`app.identifier`, `app.windows.upgradeCode`).
- The panel lets you make changes `brand:check` refuses (a failing contrast pair): it shows them, and the variant
  file will not pass CI until you fix those pairs.
- The panel cannot tune every field. Easings, z-index, layout sizes, breakpoints, identity and art are edited in
  the file. Translucent colours (the overlay scrim, the transparent scrollbar track) have no picker, because the
  native colour input has no alpha.
- A variant lives in `brand/variants/` and shares the main brand's `assets/` (art and local fonts).

## Seeing the brand: the gallery's Brand sections

The gallery (`pnpm dev`, `/__gallery`) ends with the **Brand** sections, the brand's own style sheet. Open one alone
with `?section=` (`/__gallery?section=brand-colors`):

| Section           | Shows                                                                                                 |
| ----------------- | ----------------------------------------------------------------------------------------------------- |
| `brand-colors`    | Which brand file is showing; surfaces and ink levels                                                  |
| `brand-accents`   | The accent; borders, focus ring and selection                                                         |
| `brand-tones`     | Danger, success and warning (ink and tint)                                                            |
| `brand-ui-colors` | Message and code colours; the scrim, scrollbars and line art                                          |
| `brand-palettes`  | The chart palette in slot order; every syntax scope on the code background, with a highlighted sample |
| `brand-type`      | The font roles and families, the type scale as live specimens (size and line height), the weights     |
| `brand-shape`     | The spacing scale and the corner roles (with the step each plays)                                     |
| `brand-motion`    | The elevation steps, and the durations and easings as samples that move when you press Play           |
| `brand-logo`      | `BrandMark` in each scheme and ink, its clear space, its sizes (`sm` is the minimum)                  |

Every colour is shown in **both schemes side by side**, whatever the theme (`SchemeScope`), with its token name,
its hex and oklch values (each copyable), the "use for" note from the design bible, and its contrast: the tightest
pair the [contrast policy](#contrast-policy) checks it in, and every pair behind "Show all". The figures come from
the same code as `pnpm brand:check` (an e2e test compares the two), so the gallery and the check never disagree.

Nothing is typed in: the sections read the active brand. They follow `pnpm brand:use <variant>` (the callout at the
top names the brand file and variant) and the tuning panel (`/__gallery?tune`), whose unsaved changes show in
them at once. The visuals are library components (`ColorSwatch`, `ColorSample`, `ContrastBadge`, `TokenCard`,
`TokenScale`, `TypeSpecimen`, …; [08 Components](design-bible/08-components.md)), so an app can build its own
brand page from them. The colour groups and which section shows which are one registry,
`src/features/dev-gallery/brand-data.ts`: a new colour role joins a group there (its unit test fails until it does).

## What `brand:sync` generates

`pnpm brand:sync` (`scripts/brand-sync.ts`) writes, and `--check` diffs, every brand-derived file outside the
frontend. The authoritative list is `brandOutputs()` in `scripts/lib/brand-outputs.ts`; what it owns is recorded in
`scripts/.brand-sync.manifest.json`, which is also what exempts those files from the brand audit.

| Output                                                           | What the brand decides                                                                                                                                                                                                                                                                                                                 |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src-tauri/tauri.conf.json` (owned keys only)                    | `productName`, `mainBinaryName` (slug), `identifier`, the main window's `title` and `backgroundColor`, `app.security.csp` (from `config/csp.ts`), `bundle.icon`, publisher, copyright, category, descriptions, homepage, macOS `minimumSystemVersion` (from `config/targets.ts`), WiX `upgradeCode`. Every other key is yours to edit. |
| `src-tauri/tauri.{linux,windows,macos}.conf.json`                | explicit bundle targets per OS (never `"all"`); on Linux the AppStream metainfo file installed by the `.deb`/`.rpm`                                                                                                                                                                                                                    |
| `src-tauri/Info.plist`, `src-tauri/Entitlements.plist`           | macOS: the microphone's privacy string (`native.microphoneUsage` with the app name) and the audio-input entitlement, only while voice messages are on (`messaging.voiceNotes`); `tauri.macos.conf.json` points `bundle.macOS.entitlements` at the latter                                                                               |
| `src-tauri/brand.gen.json`                                       | the window background for both schemes (compiled into the Rust shell, shown before the first paint and during resizes)                                                                                                                                                                                                                 |
| `packaging/linux/<identifier>.metainfo.xml`, `.desktop`          | AppStream metadata (name, summary, description, developer, release history) and a reference desktop entry matching what tauri-bundler installs                                                                                                                                                                                         |
| `packaging/flatpak/app.flatpak.yml`, `<identifier>.metainfo.xml` | the Flatpak manifest (app id, command, exported files) and its metainfo                                                                                                                                                                                                                                                                |
| `docs/native-builds.md` (between `brand:install` markers)        | install commands naming the current brand's artifacts                                                                                                                                                                                                                                                                                  |
| `src-tauri/icons/`, `public/brand/`                              | raster icons, see [icons](#icons)                                                                                                                                                                                                                                                                                                      |
| `packages/cli/package.json` (owned keys only)                    | the CLI's npm `name` and its `bin`: the command users type is the slug (rebuild with `pnpm cli:build`)                                                                                                                                                                                                                                 |
| `scripts/.brand-sync.manifest.json`                              | the ownership manifest and the release history (package version → first sync date; `SOURCE_DATE_EPOCH` makes it reproducible)                                                                                                                                                                                                          |

`pnpm tauri …` always runs `brand:sync` first, so a native build can never use stale brand files.

The frontend needs no generated files on disk: `tools/vite-plugin-brand` produces them on the fly.

| Virtual module / output    | Contents                                                                                                                                                                                                                                                                                                                        |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `virtual:brand-tokens.css` | the `@layer` order, every design token as a CSS custom property (`--color-*`, `--space-*`, `--font-*`, `--radius-*`, `--shadow-*`, `--duration-*`, `--easing-*`, `--loop-*`, `--layout-*`, …), precomputed hover/active shades, the reduced-motion, `prefers-contrast` and forced-colors remaps, and the `syn-*` syntax classes |
| `virtual:brand-fonts`      | the font imports or generated `@font-face` rules (see [fonts](#fonts))                                                                                                                                                                                                                                                          |
| `virtual:brand-assets`     | URLs of the icon SVG and the light and dark logo SVGs (`iconUrl`, `logoUrl`, `logoDarkUrl`)                                                                                                                                                                                                                                     |
| `index.html`               | `<html lang dir>`, `<title>`, description, application-name, two `theme-color` metas, icon links, the web manifest, the external theme-boot script, `<noscript>` and the boot-error block                                                                                                                                       |

Colors are normalized to sRGB hex and written as `light-dark(L, D)`; `[data-theme]` only switches `color-scheme`.
Token-only edits hot-reload as CSS in `pnpm dev`; changes that affect `index.html`, fonts or art reload the page.

### Everything else reads the brand, never a copy of it

- App code reads it through `import { brand } from '#brand'` (lint bans path imports of `brand/**`), and only for
  values that are not styling (the app name in copy, the locale, breakpoints). Styling uses tokens.
- CI, Dockerfiles, PowerShell, WebdriverIO and smoke scripts get names from `pnpm brand:env`
  (`BRAND_APP_NAME`, `BRAND_SLUG`, `BRAND_IDENTIFIER`, `BRAND_DEB_GLOB`, …), never as literals.
- Copy uses the `{appName}` placeholder; mock data does too, resolved when it enters the mock backend.
- Storage keys are brand-neutral (`app.v1.theme`, …), so a rename never orphans stored preferences.
- **The project data folder** (plans, the knowledge `/init` writes, lane trees, a worker's sync bundles, the CLI's own
  settings) is `projectFolderOf(brand.app)` in `brand/derive.ts`: `app.cli.projectFolder` when the brand sets one, else a
  dot and the CLI command (`app.cli.command`, itself the slug unless set). The default brand's command keeps projects
  that already hold their data working. The runtime takes it as a required value (`dataFolder`), the reference server
  as `PROJECT_FOLDER` (default: a dot and `APP_NAME` in kebab-case; a deployment of a brand pins that brand's folder, and
  a worker uses its own brand's, so the two must name the same folder), the app reads it from the brand. Nobody spells it:
  the brand audit refuses the default brand's folder as a literal path segment in code, tests, scripts and docs.

### The brand audit

`scripts/brand-audit.ts` (part of `brand:check`) searches every tracked and untracked, non-ignored file for the
active brand's identity strings (app name, slug, compacted name, identifier, publisher, homepage host, project data
folder), every
distinctive color literal (hex with or without alpha, `rgb()` channels, its own spelling) and its font family names.
They may appear only in `brand/**` (or the active brand file and its `assets/`), in what the manifest lists as
generated, in `pnpm-lock.yaml`, and in fenced code blocks in `docs/**.md` that follow a `<!-- brand-example -->`
line. A `GENERATED` header alone exempts nothing.

So after a rebrand the audit also catches **leftovers of the old brand** that someone hard-coded, and it keeps
docs, tests and code brand-neutral. Tests read brand values from the brand module instead of repeating them.

## Naming style and vocabulary

The brand pack also carries the product's own words: `brand/vocabulary.ts` holds every term in both naming styles
(`cuck`, the joke, and `standard`, plain wording for work use), and `personalization.namingStyle` in
`brand/brand.config.ts` is the style people get until they choose one in Settings › Appearance › Naming style (or
the CLI's `namingStyle` setting). A host that ships for work sets `namingStyle: 'standard'`; both command names always
work whatever the style. The one resolver is `resolveNamingStyle` (`@cuckcode/ui/commands`): the person's pick, else
the brand's default, else `cuck`; a language without cuck wording shows standard.

## Sticky identity

These values must never change after the first release. Decide them before shipping.

| Value                          | Where                       | Why it is sticky                                                                                                                                                                                                                                                                                        |
| ------------------------------ | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app.identifier`               | `brand/brand.config.ts`     | Names the WebView data directory (local storage: theme, zoom, drafts), the log and window-state directories, the macOS bundle id, the Flatpak app id and AppStream component id (and a future Android application id). Changing it orphans user data and makes the OS treat the app as a different one. |
| `app.windows.upgradeCode`      | `brand/brand.config.ts`     | Ties MSI upgrades together. A new code installs side by side instead of upgrading. Generate a fresh UUID per brand — the default one is shared by everyone who cloned this skeleton.                                                                                                                    |
| `useHttpsScheme` (main window) | `src-tauri/tauri.conf.json` | Decides the app's origin on Windows (and Android): `http://tauri.localhost` or `https://tauri.localhost`. Web storage is per origin, so flipping it loses everything stored.                                                                                                                            |

Two on-disk markers are **file formats, not brand words**, and stay spelled `cuck` under every brand (A1.14): a
worker's lane clone records the lane it holds as `cuck.lane` / `cuck.laneBranch` in its own git config
(`packages/cli/src/worker/lanes.ts`), and a plan file opens with `<!-- cuck-plan` (`packages/agent-runtime/src/planning/file-store.ts`).
Nobody reads them but the app, and deriving them from the brand would make a rebranded build lose every lane and plan
an earlier build wrote. The project folder (`app.cli.projectFolder`) is brand-derived but chosen once per
project (L.14): renaming it later leaves existing projects' folders where they are.

Changing the **app name** loses no data, but it is not cosmetic either: the slug derived from it is the Debian/RPM
package name and the binary name, and `productName` names bundles, desktop entries and install directories. A
renamed app installs as a new package next to the old one; plan a migration if users already have it.

The schema checks the identifier's shape (at least three dot-separated lowercase segments, each starting with a
letter, only `a-z0-9`, no Java keywords, not ending in `.app` — the intersection of Apple, Android and Flatpak
rules) and the slug (`^[a-z0-9][a-z0-9-]{1,38}$`, not a Windows device name). It cannot tell whether you kept
someone else's identifier or upgrade code: that part is on you.

## Contrast policy

`brand/brand.schema.ts` checks WCAG 2.x contrast for **both schemes**. Semi-transparent colors are composited first
(a background over the scheme's `bg`, a foreground over its background), so the check is about what is painted.

| Rule           | Foreground                                        | Background                                                                           | Minimum |
| -------------- | ------------------------------------------------- | ------------------------------------------------------------------------------------ | ------- |
| `text`         | `fg`, `fgMuted`, `fgSubtle`                       | `bg`, `surface`, `surfaceRaised`, `surfaceSunken`, `messageAssistant`, `messageUser` | 4.5     |
| `status-text`  | `danger`, `success`, `warning`, `accent`          | `bg`, `surface`, `surfaceRaised`, `surfaceSunken`, `messageAssistant`                | 4.5     |
| `text-on-fill` | `accentFg`, `dangerFg`, `messageUserFg`, `codeFg` | `accent`, `danger`, `messageUser`, `codeBg` (respectively)                           | 4.5     |
| `indicator`    | `focusRing`, `borderStrong`                       | every text surface and `codeBg`                                                      | 3       |
| `selected`     | `accent`                                          | `accentSubtle`                                                                       | 3       |
| `syntax`       | every `syntax.*` scope                            | `codeBg`                                                                             | 4.5     |
| `chart`        | every `chart.*` series slot                       | `surfaceRaised`, `surface`, `bg`                                                     | 3       |
| `text`         | `fg`, `fgMuted`, `fgSubtle`                       | `accentSubtle`, `successSubtle`, `warningSubtle`, `dangerSubtle` (tinted panels)     | 4.5     |
| `indicator`    | `success`, `warning`, `danger`                    | `successSubtle`, `warningSubtle`, `dangerSubtle` (respectively; tone icons)          | 3       |

- **Interaction shades.** `accent`, `danger`, `surface`, `surfaceRaised`, `surfaceSunken` and `messageUser` get
  precomputed `-hover`/`-active` shades (`derive.hoverMix`/`activeMix` percent of `fg` mixed in, in OKLab). Every
  pair above whose background has shades is checked again on each shade. These misses are errors today
  (`INTERACTION_STATE_LEVEL` in `tools/vite-plugin-brand/contrast.ts`; set it to `'warning'` to report them without failing).
  When they fail, lower the mix percentages or adjust the base colors.
- **`chart`** is the data-visualisation palette (`brand/chart-series.ts` lists the slots): the n-th series of every
  chart takes slot n (`--color-chart-<n>`), wrapping after the last. Order it so neighbours differ in hue and
  lightness; forced colors draw every slot in one ink, and charts fall back on their legend order and data table.
- **Echoes.** A syntax scope or a chart slot may name a role instead of a pair (`keyword: 'accent'`,
  `'1': 'accent'`): it is then that role's pair, in the tokens and in every contrast check above, so it follows the
  role through a rebrand and through every design variant (`brand/color-refs.ts`). This brand echoes the accent in
  `syntax.keyword`, `syntax.section` and `chart.1`; write a pair to break the link. `accentSubtle` (a tint of the
  accent) and `focusRing` cannot echo: retint them by hand when the accent changes (`pnpm brand:check` warns while
  `accentSubtle` is still on another hue than the accent).
- **`motif`** is the brand's thread (a brand glyph's accent detail, the mark's iris and the watcher's pupil, the
  wordmark's second word), checked at 3:1 against every surface like `focusRing`; never use it for body text.
- **`prefers-contrast: more`** remaps `border` → `borderStrong` and `fgMuted`/`fgSubtle` → `fg`; those pairs are
  already in the table, so the remap is covered. With the High contrast setting (capability
  `personalize.accessibility`) the plugin instead derives a high-contrast set from the brand and from each
  selectable theme, which must meet a higher bar (`HIGH_CONTRAST_BAR`: 7:1 text, 4.5:1 indicators); the build fails
  when it cannot ([accessibility-settings](recipes/accessibility-settings.md)).
- **Forced colors** (Windows contrast themes, Firefox "override colors") remap every role to CSS system colors; the
  brand cannot break them.
- `bg` must be fully opaque in both schemes (everything else is composited on it). A color outside sRGB is accepted
  with a warning and clipped.

`pnpm brand:check` prints the pair count and either every failing pair or the eight tightest passing ones. For the
default brand at the time of writing:

<!-- brand-example -->

```text
brand:check contrast — 302 pairs, 0 below minimum. Tightest:
  ok   light borderStrong on messageUser:active          3.04:1 (min 3, indicator)
  ok   light borderStrong on surfaceSunken:active        3.05:1 (min 3, indicator)
  …
```

`tests/fixtures/brands/low-contrast.ts` misses one pair per rule family and must fail validation; the schema tests
keep the policy honest.

## The terminal

The CLI does not paint the app's surfaces: a terminal draws on its own background, and an app surface painted there
reads as a block. The optional `terminal` block gives it tones per terminal background:

```ts
terminal: {
  dark: { accent, muted, faint, success, danger, warning, tints: { panel, input, status, ask, diffAdd, diffDel } },
  light: { …the same keys },
  unknown: { accent, muted, success, danger, warning }, // no `faint` (dim is used), never `tints`
},
```

- `accent` is the one colour accent (in this brand, the red thread: the mark's iris and the permission thread).
  `muted` is secondary text, `faint` decoration (a diff's gutter).
- `tints` are the fills: `panel` and `input` (the prompt bar), `status` (the status bar), `ask` (the permission
  question; keep it neutral, the thread carries the urgency) and `diffAdd` / `diffDel` (a diff's rows, 24-bit only).
- `unknown` is for a terminal that does not say what its background is. Pick mid tones that hold about 3.5:1 on
  black and on white. The schema refuses fills there, since there is nothing to fill against.
- Which set is used: the `theme` setting, else the terminal's answer to an OSC 11 query (asked once, about 100 ms at
  most, before the session starts), else `COLORFGBG`, else `unknown`.
- Without the block, the CLI paints the app's colour pairs (`accent`, `fgSubtle`, the `*Subtle` fills), the dark ones
  when the background is unknown, and fills nothing there.

The signs themselves are code, not brand data: `packages/cli/src/terminal/glyphs.ts` holds every one in one table
(the mark is drawn from `GLYPHS.mark`), with an ASCII twin a terminal without the glyphs gets (a non-UTF-8 locale, the
Linux console, the old Windows console; `<PREFIX>_ASCII=1|0` forces it). A rebrand that changes the mark changes that
file and the CLI's tests (`packages/cli/test/tui-chrome.test.ts`, `brand-terminal.test.ts`).

## Themes people can pick and the reading font

`personalization` (optional) says what people may change for themselves:

- `themes`: the `brand/variants/` file names offered in Settings › Appearance › Theme. Each is validated like the
  brand by `pnpm brand:check`, and becomes token overrides on `<html data-brand-theme>` (colour, shadows, corners,
  focus ring, icon stroke, motion; never type or layout)
  ([add-a-user-selectable-theme](recipes/add-a-user-selectable-theme.md)).
- `readingFont`: the typeface of Settings › Accessibility › Reading font (a Fontsource package or a system font,
  OFL or permissive). It is loaded only when someone chooses it, and its family name lives here like the other
  fonts.

<!-- brand-example -->

```ts
personalization: {
  themes: ['dusk', 'high-contrast'],
  readingFont: {
    family: 'Atkinson Hyperlegible Next Variable',
    fallback: ['system-ui', 'sans-serif'],
    source: { kind: 'fontsource', package: '@fontsource-variable/atkinson-hyperlegible-next', entry: 'index.css' },
  },
},
```

## Fonts

Three roles: `typography.fonts.sans` (body and UI text), `typography.fonts.mono` (code) and
`typography.fonts.display` (every `h1`–`h6` and the empty-state title; give it the sans values for a single-family
brand). Each has a `family`, a `fallback` stack (appended after the family; CSS generic keywords are emitted
unquoted) and a `source`:

| `source.kind` | Fields                                                                                       | What the plugin does                                                                                                                                                                          |
| ------------- | -------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `fontsource`  | `package` (npm name), `entry` (CSS file in the package, e.g. `index.css`, or a list of them) | imports each entry, in order; Vite emits the font files as hashed assets. `family` must equal the family every entry declares (checked at build start, with the declared names in the error). |
| `local`       | `files: [{ file, weight, style }]`, paths relative to `assets/fonts/`                        | generates `@font-face` rules (`font-display: swap`); missing files fail the build. `weight` is a number or a range like `"100 900"`.                                                          |
| `system`      | —                                                                                            | nothing to load; the family and fallback stack do the work                                                                                                                                    |

- Add a Fontsource package with an exact pin: `pnpm add -E @fontsource-variable/<name>` (the 7-day release-age
  policy applies). Its licence is checked and listed by `pnpm check:licenses` / `pnpm licenses:gen` like any
  package (Fontsource families are SIL OFL 1.1: embed freely, never sell the font files alone). A `local` font is
  not a package: add its family and licence to `ASSETS` in `config/licenses.ts` ([licensing](licensing.md)) When a rebrand stops using a Fontsource package, remove it (`pnpm remove <package>`) and run `pnpm licenses:gen`, so
  the notices no longer list it.
- Fonts are never inlined as data URLs (CSP `font-src 'self'`) and are bundled, so the native app works offline.
- Several entries add faces from the same package: a variable font's optical-size axis and its italics
  (`entry: ['opsz.css', 'opsz-italic.css']`), or the italic of a body face (`['index.css', 'wght-italic.css']`).
  Browsers download a face only when the page uses it, so an italic nothing sets costs nothing at run time.
- Components use `var(--font-sans)` / `var(--font-mono)` / `var(--font-display)`; the family name itself appears
  only in the brand file (the audit hunts it).

<!-- brand-example -->

```ts
typography: {
  fonts: {
    sans: {
      family: 'Inter Variable',
      fallback: ['system-ui', '-apple-system', 'Segoe UI', 'Roboto', 'sans-serif'],
      source: { kind: 'fontsource', package: '@fontsource-variable/inter', entry: 'index.css' },
    },
    mono: {
      family: 'Acme Mono',
      fallback: ['ui-monospace', 'Menlo', 'Consolas', 'monospace'],
      source: { kind: 'local', files: [{ file: 'acme-mono.woff2', weight: '100 900', style: 'normal' }] },
    },
    display: {
      family: 'Fraunces Variable',
      fallback: ['ui-serif', 'Georgia', 'serif'],
      source: { kind: 'fontsource', package: '@fontsource-variable/fraunces', entry: ['opsz.css', 'opsz-italic.css'] },
    },
  },
  // scale, weight, letterSpacing …
},
```

## Icons

**UI icons.** The brand draws its own glyphs for its moments (tabs, send, new chat, notifications…) and the base
set (lucide) for everything else. `icon.glyphs: 'base'` in the brand file switches every icon to the base set in
one line; to redraw them for the new brand instead, follow
[07 Graphics › Recipe](design-bible/07-graphics.md#recipe-adding-a-glyph). Each brand glyph's one accent path is
drawn in `color.motif` (the thread), so a brand recolours them all with one value. The spot illustrations
(`packages/ui/src/Illustration/spots.ts`: the tag eye over tonal shapes) and the live mark
(`packages/ui/src/TagEye/art.tsx`: the tag eye drawn in the theme's inks, beside every reply, which morphs into the
watching eye while work runs; `Watcher` and `SwellIndicator` draw its eye) are drawn in the brand's pen too: redraw
them, or keep them if they suit. The live mark is not the logo file: a rebrand with other art redraws it too.

**App icon and logo.** This brand ships its own art in `brand/assets/` (the tag eye, an eye whose corners are `<`
and `>` with a red iris: the in-app logo in one ink baked per scheme, the iris in the thread red, and the app icon,
the white eye on a near-black tile). Without overrides, **default art is generated from the brand colors:** a text-free
chat-bubble mark — an accent tile with an `accentFg` bubble and accent "typing" dots for the app icon, and the bubble
alone in accent for the in-app logo (`BrandMark`, in Settings → About and the gallery). It needs no fonts, so every
rasterizer renders it identically, and it stays inside the maskable safe zone so the same art works for OS icon masks.

The app icon is one image for both color schemes (the OS shows it on its own surfaces, so it uses the light-scheme
accent). The in-app logo sits on the app's surfaces, so it has a light and a dark variant: the generated one uses
`color.accent.light`/`accentFg.light` and `color.accent.dark`/`accentFg.dark`, and `BrandMark` shows the variant for
the resolved theme (an explicit theme, else the OS preference). `BrandMark ink="accent"` does not use the logo's
colors at all: it fills the logo's shape (its alpha, used as a mask) with the `accent` token, so any logo works there.
The small mark beside each reply is the live mark (`TagEye`, above), drawn in the theme's tokens.

**To use your own art**, put SVGs in `brand/assets/` (next to the brand file) and reference them:

<!-- brand-example -->

```ts
assets: { iconSvg: 'icon.svg', logoSvg: 'logo.svg', logoDarkSvg: 'logo-dark.svg' },
```

`logoSvg` is used on light surfaces and, unless `logoDarkSvg` is set, on dark ones too, so a single logo that works on
both needs only `logoSvg`. Each field is optional: anything left out is generated.

Custom art keeps its own colours: a colour rebrand does not repaint it. `pnpm brand:check` warns (without failing)
when an asset SVG uses a hex colour that is no longer in the brand's palette. Either update the art to the new
palette, or remove the `assets` entries to fall back on the generated mark, which always uses the brand's colours.

Overrides must be static SVG: no `<script>`, `<foreignObject>`, HTML, event-handler attributes, `javascript:` URLs,
non-raster `data:` URLs or DTD entities (the plugin rejects them with the reason). Use a square icon with its
important content inside the central 80 % circle.

**Rasterizing** is part of `pnpm brand:sync`. It runs `tauri icon` (the pinned Tauri CLI, resvg) only when the icon
SVG or the output contract changed, and writes:

- `src-tauri/icons/` — the bundler's set (`32x32.png`, `128x128.png`, `128x128@2x.png`, `icon.icns`, `icon.ico`, plus
  the Windows Store sizes); the mobile sets `tauri icon` also writes are removed until the mobile milestone;
- `public/brand/` — `icon-32.png` (favicon), `apple-touch-icon.png`, `icon-192.png` and `icon-512.png` (web manifest).

`brand/.icon-source.sha256` records the source hash and the hash of every output, so `brand:check` also reports a
hand-edited, missing or extra icon file. The web build links only PNGs rasterized from the active icon; the SVG
icon and the manifest always come from the plugin. `node scripts/brand-sync.ts --skip-icons` syncs text outputs only.

## The wordmark

The wordmark (`Wordmark`, in the welcome screen and About) is set from the app name in the display font at
`typography.weight.heavy` (bold without it): the first word as written, the rest in capitals in `color.motif` (this
brand: "Cuck" + "CODE"). `wordmark.eyeO` decides where the mark stands in for the first O of its second word:

```ts
wordmark: { eyeO: 'large' }, // 'large' (default): the large appearances (welcome, About); 'always'; 'never'
```

Leave `wordmark` out for the default. A large wordmark always carries the eye once: where it is not the O, the mark
stands before the words. A name with no O in its second word gets the mark before it the same way. Code asks
`wordmarkShowsEye(brand, 'large')` or `(brand, 'small')` (`brand/derive.ts`) rather than reading the field, so a new
choice changes one function; the app passes the words and the choice to the UI kit (`installKitBrand`'s `wordmark`).

## Other brand fields

- **Scales and sizes:** `space`, `radius`, `shadow` (per scheme), `motion` (durations and easings; reduced motion
  zeroes durations), `zIndex`, `icon`, `focusRing`, `layout` (rail, sidebar, content width, header, bottom tabs,
  composer max height, history-loader height, `minRowEstimatePx`, `touchTarget`, `panelGap`: the strip of
  `surfaceSunken` between the floating shell panels).
- **Corner roles:** `radiusRoles` maps what a corner belongs to onto a `radius` step, so buttons, fields, panels
  and pills retune independently: `inline` (keycaps, inline code, checkboxes, tooltips), `control` (buttons, icon
  buttons, segmented controls, menu and navigation items), `field` (text fields, text areas, selects), `container`
  (cards, code blocks, tables, settings sections), `message` (the user's bubble), `overlay` (menus, popovers,
  toasts), `panel` (the floating shell panels, dialogs, drawers) and `pill` (badges, chips, the round composer
  action). Each becomes `--radius-<role>: var(--radius-<step>)`; components read the role, so moving a step moves
  every role on it and remapping a role moves only that role. Geometric circles (avatars, spinners, switch tracks)
  keep `--radius-full`.
- **Motion:** `motion.easing.glide` is the curve for things that arrive and settle (it may overshoot; this brand sets it
  to the standard curve, so nothing bounces);
  `motion.loop.drift` is one cycle of a slow motion loop (the voice mode's waves; zeroed under reduced motion like
  every duration) and `motion.loop.breath` one cycle of the opacity-only pulse that replaces it under reduced motion
  (kept there, so it must only ever animate opacity).
- **Every value reaches the UI:** `tools/vite-plugin-brand/token-consumers.test.ts` fails when a generated token has
  no consumer, so the schema offers no steps "for later". A transition that should not animate declares none (and
  reduced motion zeroes every duration), and in-flow content stacks by document order without a `zIndex` layer.
- **Breakpoints:** `breakpoints.medium` and `breakpoints.expanded` (CSS px, min-width) decide the `compact` /
  `medium` / `expanded` layout. CSS never writes a breakpoint: it keys off `html[data-layout]`.
- **Scrollbars:** the scrollbar colors (`color.scrollbarThumb`, `scrollbarThumbHover`, `scrollbarTrack`) apply in every
  engine. `scrollbar.legacyStrategy` and `scrollbar.size` apply only to engines without `scrollbar-color` (Safari
  < 26.2, WebKitGTK < 2.52.3): `'webkit-pseudo'` (brand-colored classic scrollbars, `size` thick) or `'native'`
  (untinted OS overlay scrollbars). Engines with `scrollbar-color` draw their own thin scrollbar, whose thickness CSS
  cannot set, so `size` has no effect there.
- **Locale:** `app.locale` sets `<html lang dir>` and date/number formatting; copy itself lives in `src/copy/en`.
