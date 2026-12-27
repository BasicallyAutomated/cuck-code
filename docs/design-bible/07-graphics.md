# 07 Graphics

The logo, icons, illustration, imagery and charts. One pen draws all of them: 2px lines on a 24 grid, straight
lines and squared corners, round caps (the icon grammar requires them), in the brand's stroke width
(`--icon-stroke`, from `icon.strokeWidth` in the brand file). Red appears in art only as the **thread**: one small
detail that is the point of the drawing (the mark's iris, the one telling part of a glyph), never a fill or a
second colour.

## Logo

The mark is the **tag eye**: an eye whose corners are the code tag's `<` and `>`, around a red iris dot (no
lids: the owner dropped them on 2026-11-20). It reads as a code tag and an eye at once: watch the AI write your code. The art lives in
`brand/assets/`.

- It is shown in the app through `BrandMark`, the only module that imports brand art, and drawn live by `TagEye`
  (the mark that watches, below), which draws the same shapes in the theme's inks. [review]
- SVG files may be imported only inside `packages/ui/src`. [lint: restrict/svg-imports]

| Variant                     | File / API                                          | Use                                                                                 |
| --------------------------- | --------------------------------------------------- | ----------------------------------------------------------------------------------- |
| In-app logo, light surfaces | `brand/assets/logo.svg` (`assets.logoSvg`)          | `BrandMark` on light: the eye in `fg`, the iris in the thread (`motif`)             |
| In-app logo, dark surfaces  | `brand/assets/logo-dark.svg` (`assets.logoDarkSvg`) | `BrandMark` on dark: the same, in the dark scheme's `fg` and `motif`                |
| Beside a reply              | `TagEye` (MessageFrame's `mark`)                    | The eye beside a reply: the logo's inks on the latest, watching while it streams    |
| One-ink signature           | `BrandMark` or `TagEye` `ink="accent"`              | The mark in one ink; follows `--color-accent`                                       |
| Quiet signature             | `BrandMark` or `TagEye` `ink="ink"`                 | The mark beside every other reply, in `--color-fg-muted`                            |
| App icon                    | `brand/assets/icon.svg` (`assets.iconSvg`)          | The white eye on a tile of the light `fg`, the dark `motif` iris: OS icons, favicon |

- **Sizes:** `BrandMark` takes `size` `sm`, `md` or `lg` (or `fill`, the intro's splash when the host installs no wordmark). `sm` is the minimum. MUST NOT draw the mark smaller,
  because the tag's corners and the iris close up below it. [typecheck] [review]
- **Clear space:** keep at least a quarter of the mark's box empty on every side. No text, icon or edge may
  enter it. [review]
- **Backgrounds:** only the plain surfaces (`bg`, `surface`, `surfaceRaised`, `surfaceSunken`), in either
  scheme. The right variant shows by itself. [review]
- **Naming:** `BrandMark` is named "{appName}" by default. Set `decorative` when text next to it already names the
  app. [review]
- **The app icon** keeps its important content inside the central 80% circle, so OS masks never crop the eye.
  One image serves both schemes. See [rebranding › icons](../rebranding.md#icons). [review]

### The wordmark

`Wordmark` sets the product's name: "Cuck" + "CODE" in the display face at its heaviest weight (`weight.heavy`),
tracking `tight`, with CODE in the thread (`--color-motif`). It mirrors AutoHUB's "Auto" + "HUB". The two words
come from the app name (`wordmarkWordsOf`: the first word as written, the rest in capitals), so a rebrand's name sets
itself. On **large appearances** (`size="lg"`: the welcome screen, About) the eye stands in for the O of CODE:
"Cuck C◉DE". One brand setting decides where:

| `wordmark.eyeO` (brand file) | The eye replaces the O                              |
| ---------------------------- | --------------------------------------------------- |
| `'large'` (the default)      | on large appearances only; small lockups stay plain |
| `'always'`                   | on every wordmark, the header lockups too           |
| `'never'`                    | nowhere: the wordmark is always letters             |

- **The eye appears once.** A large wordmark whose O is not the eye draws the mark before the words instead; a
  small one draws it only on `withMark`. [test: packages/ui/src/Wordmark/Wordmark.test.tsx]
- **The eye in the O is the logo**, masked over CODE's colour and sized to the capitals, so it follows the theme
  and any brand's mark.
- The app hands the setting to the kit (`installKitBrand`'s `wordmark`, src/app/boot-lang.ts); scripts and tests
  read it through `wordmarkShowsEye(brand, appearance)` in `brand/derive.ts`, never by comparing the string.
  [review]

### The watcher: the mark at work

**The watcher is the mark itself, watching** (2026-11-29: the old watcher, a lid and a square pupil over a
red line, inverted the logo's colours and read as a second logo). One drawing serves both, `packages/ui/src/TagEye/art.tsx`:

| State    | Drawing                                                                                                                                                      |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| At rest  | The logo, `<•>`: the same shapes, the tags in the line ink, the iris in the thread                                                                           |
| Watching | The `<` turned a quarter up, opened to 130°: a lid over the iris. The `>` turned the other way, flat: a line under it. The iris is the pupil, looking around |

- **The colours never change** between the two (and never invert): the line ink for the tags, lid and line; the
  thread for the iris. One-ink marks (`ink="accent"`, `ink="ink"`) keep their one ink in both.
- **`TagEye`** is the mark that watches: beside a reply (MessageFrame draws it, `watching` while the reply
  streams), it morphs into the eye as the reply starts and back to the logo as it ends. **`Watcher`** (a page or
  panel at work: `size` `inline`, `sm`, `md`, `lg`; `label` makes it a polite status) and **`SwellIndicator`** (text
  size, in a line) draw the watching eye where no mark is near; they open from the logo as they appear.
- **One eye per working thing.** Where the reply's mark is shown, its footer and its thinking say what it is doing
  in words, with no second eye; a reply without its own mark (one that follows another) shows the SwellIndicator.
- **Motion:** the morph takes two slow durations: the tags turn and travel, and fold (the lid opens, the line
  flattens) in the second; back, they unfold in the first. The pupil's cycle is twelve slow durations: it holds,
  drifts to the inline start, holds, drifts to the end, holds, comes home, and blinks once a little after the
  middle. Standard easing, no overshoot.
- **`once`:** a brand moment (the not-found page) opens from the logo, looks around a single time and rests, open.
- **Reduced motion** (and `still`): the states swap without the morph, and the eye holds still, open, the pupil
  centred. The text beside it says what is happening.
- It is never decoration: no watching where nothing is working.

**Misuse.** MUST NOT, all [review]:

- recolour the mark, except through `ink="accent"` or `ink="ink"`;
- paint the eye red, or add red anywhere but the iris;
- stretch, skew, rotate or flip it;
- add a shadow, glow, outline, gradient or texture;
- put it on a photo, a pattern, a tone tint or an accent fill;
- separate the iris from the tag, add lids or bridges between the corners, or rearrange them;
- animate it, except as the watcher (`TagEye` watching, `Watcher`, `SwellIndicator`), and only for work in progress;
- put text inside it or lock it up with a tagline;
- use the app icon inside the app in its place.

## Icon grammar

### The hybrid rule

The icon family is **hybrid**:

- **Brand glyphs** are hand-drawn for the brand's moments: the navigation destinations, send, new chat,
  notifications, the account fallback, the assistant, search and settings, the coding agent's own things
  (terminal, machine, memory, knowledge, review, approvals) and the messaging actions (attach, mic, emoji, reply,
  thread, pin, mention, upload, offline). Their path data lives in `packages/ui/src/Icon/glyphs/drawings.ts`, named by what
  they draw (`arrow`, `flask`, `tagEye`), and `BRAND_GLYPHS` in `packages/ui/src/Icon/registry.ts` maps a semantic name to
  one.
- **Base-set glyphs** cover everything else: chevrons, close, copy, check, the editor toolbar (bold,
  italic, list, heading, link, code, quote), read receipts (`checkCheck`) and the other utility icons. They come
  from the base set (lucide), tuned by the brand stroke so the two families sit together.
- **Every name has a base glyph,** brand glyph or not (`ICON_GLYPHS`). It is the fallback.
- **The brand file picks the family:** `icon.glyphs` is `'brand'` (draw brand glyphs where a name has one) or
  `'base'` (every icon from the base set). A rebrand that does not want this brand's art switches it in one line.
  [typecheck]
- **A new icon maps a base glyph. Only a brand moment gets a custom glyph** (a tab, a primary messaging action, an
  empty-state hero). A drawn glyph costs design and review at three sizes in two schemes; a utility icon never
  earns one. [review]

Hard rules:

- MUST render icons with `Icon` (or a component's `icon` prop) by **semantic name** from `ICON_NAMES`. Never import
  an icon library outside `packages/ui/src/Icon/registry.ts`. [lint: restrict/icon-imports]
- MUST NOT render a raw `svg` outside `packages/ui/src`. [lint: local/restricted-elements]
- Every `svg` outside message content is stamped `data-ui`, which `Icon` does for you. [test: tests/harness/dataUi.ts]
- A name means a **job**, not a picture: `send`, `newChat`, `routeLab`. Swapping the picture is a one-line change
  in the registry. [review]
- Every brand glyph follows the grammar below, which `pnpm check:icons` checks. [test: scripts/check-icons.test.ts]

### Grid and keylines

Every glyph uses the same 24 × 24 grid, so brand and base glyphs align:

| Property     | Rule                                                                                                         |
| ------------ | ------------------------------------------------------------------------------------------------------------ |
| Canvas       | `viewBox="0 0 24 24"` (`Icon` sets it; the data holds only path data)                                        |
| Live area    | 2 to 22 on both axes (a 2-unit keyline). Nothing crosses it, curves included (`pnpm check:icons`).           |
| Optical size | Round shapes may touch the keyline. Square shapes stop about one unit inside it, so both look the same size. |
| Spacing      | No two strokes closer than about 2 units, so the glyph still reads at 16 px.                                 |
| Dots         | A small stroked ring (radius about 1.6) reads as a solid dot: the iris. No fills.                            |
| Paths        | At most four paths per glyph, at most one of them accent (`pnpm check:icons`).                               |

### Stroke, caps and corners

- **Stroke only,** in `currentColor`, at the brand stroke width. The `Icon` CSS sets `stroke-width` from
  `--icon-stroke`. A brand glyph's data holds only `d` and `accent`, so it cannot carry a fill, a width or a
  colour. [test: scripts/check-icons.test.ts]
- **Round caps and round joins,** always (`Icon` sets them for brand glyphs). [test: scripts/check-icons.test.ts]
- **Corners and lines:** brand glyphs are drawn in straight lines and squared corners (boxes, chevrons, rails); a
  curve only where the thing is round (a lens, a head, a bell's dome). The renderer's round caps and joins are the
  only softness. Base glyphs keep their own corners. [review]
- **The thread:** a brand glyph MAY have **at most one** accent path, and it is the red thread: the one detail that
  says what the glyph does (the head of send, the plus of new chat, the needle of the dial, the eye's iris). `Icon`
  paints it with `--color-motif` through CSS, stamped `data-thread`; on a filled control (a primary, composer or
  danger button) it takes the control's ink instead, because red on a near-black or red fill would not hold 3:1.
  Forced colours draw it in the text colour. All other strokes follow the text colour.
  [test: scripts/check-icons.test.ts]
- **Keep the thread small.** A line, a short bar, a small square or a dot; never the whole outline. [review]
- **Small-size variants:** a glyph MAY carry a plainer `small` drawing that `Icon` uses at `sm` (16 px). Use one when
  a detail closes up at 16 px: a seam goes, the chip loses its side pins. Review both drawings. [review]

### Metaphors

| Name                                 | Drawing (`DRAWINGS`) | Metaphor (the thread in italics)                                                                               |
| ------------------------------------ | -------------------- | -------------------------------------------------------------------------------------------------------------- |
| `send`                               | `arrow`              | a shaft and _its head_                                                                                         |
| `newChat`                            | `sheetPlus`          | a sheet open at its corner, _a plus_ rising out of the gap                                                     |
| `assistant`                          | `tagEye`             | the mark: `<` and `>` as an eye's corners, _the iris_                                                          |
| `routeChat`                          | `bubble`             | a squared speech box, _the message line_                                                                       |
| `routeDashboard`                     | `dial`               | a dial of straight segments, _the needle_                                                                      |
| `routeFiles`                         | `folder`             | a folder with a stepped tab, _the sheet inside_                                                                |
| `routeLibrary`, `knowledge`          | `books`              | two volumes side by side, _the bookmark_                                                                       |
| `routeWorkspace`                     | `briefcase`          | a squared case, a seam across, _the clasp_                                                                     |
| `routeLab`                           | `flask`              | a flask with a straight neck, _its level_                                                                      |
| `routeSettings`, `settings`          | `sliders`            | two rails, _their knobs_                                                                                       |
| `routeApprovals`                     | `checkBox`           | a square box, _the check_                                                                                      |
| `routeCalendar`                      | `calendar`           | a page-a-day with rings and a header rule, _today's square_                                                    |
| `routeDocuments`                     | `page`               | a page with a squared dog-ear, _the short last line_                                                           |
| `routePeople`                        | `people`             | a person in front, _the one behind_                                                                            |
| `search`                             | `lens`               | a lens, _its handle_                                                                                           |
| `terminal`                           | `terminal`           | a window with a prompt chevron, _the cursor line_                                                              |
| `server`                             | `stack`              | two stacked units, _the lower one's status light_                                                              |
| `memory`                             | `chip`               | a chip with its pins, _the cell at its core_                                                                   |
| `review`                             | `plusMinus`          | a diff's plus over _its minus_                                                                                 |
| `notifications`                      | `bell`               | a bell with straight sides, _the clapper_                                                                      |
| `profile`                            | `profile`            | head and shoulders in a square frame (no thread)                                                               |
| `attach`                             | `paperclip`          | a paperclip of straight runs (no thread)                                                                       |
| `mic`, `emoji`, `reply`, `mention`   | `mic`, `smile`, …    | a squared capsule, _its grille_; a face, _the smile_; an arrow turning back, _its head_; an @, _its a_         |
| `thread`, `pin`, `upload`, `offline` | `threads`, …         | a message and its reply, _the first line_; a tack, _the needle_; a tray, _the arrowhead_; a cloud, _the slash_ |

### Labels next to icons

| Context                                                                                 | Rule                                                                                              |
| --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Navigation (rail, tabs, drawer)                                                         | MUST show a visible text label under or beside the icon (`NavItem` requires `label`). [typecheck] |
| A primary or destructive action                                                         | MUST be a `Button` with text; the icon is optional and decorative. [review]                       |
| A frequent, well-known action in a dense spot (close, copy, more, send in the composer) | MAY be icon-only. [review]                                                                        |
| Any icon-only control                                                                   | MUST be an `IconButton` with a `label`. The label is its accessible name and tooltip. [typecheck] |
| A standalone icon that means something (not next to text)                               | MUST pass `label` to `Icon`. [review]                                                             |
| An icon next to text that says the same                                                 | Leave `label` off: the icon is decorative (`aria-hidden`). [review]                               |

- **Icon sizes:**
  - `sm` sits with small text;
  - `md` (the default) sits in controls;
  - `lg` is for the empty state and other lone icons.
- **Size tokens:** `--icon-size-sm`, `--icon-size-md` and `--icon-size-lg`, through the `size` prop. [typecheck]

## Illustration

The brand has two motifs and the spot illustrations. All are line art in the brand pen.

| Motif       | Component / file                               | Colour                                                                     | Where                                                                                |
| ----------- | ---------------------------------------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| The tag eye | `BrandMark` (the logo art), `TagEye`           | logo ink, `--color-accent` (`ink="accent"`) or the muted ink (`ink="ink"`) | the brand's signature: the mark, beside replies (the logo's inks on the latest only) |
| The watcher | `TagEye` watching, `Watcher`, `SwellIndicator` | the mark's own inks: text ink, the pupil in `--color-motif`                | only while something works for the person (above)                                    |
| Spots       | `Illustration`                                 | text ink, tonal fills, the iris in `--color-motif`                         | empty, no-results, offline and welcome moments                                       |

- **Palette limit:** illustration uses the text ink for lines, the text ink at a low opacity for tonal shapes, and
  `--color-motif` (the thread) for exactly one element: the eye's iris. MUST NOT use chart colours, other tones or
  a second red element. [review]
- **Stroke family:** the icon pen (`--icon-stroke`), round caps and joins, and non-scaling strokes, so the line
  weight is the same at every size. [review]
- **Depth by opacity, not colour:** what sits further back fades (0.7, 0.45: a second row, a far shape). [review]
- **Composition:**
  - at most one motif per view;
  - centred above, or beside, the text it accompanies;
  - never behind text;
  - at least `--space-6` of air around it. [review]
- **Decorative only:** a spot never carries information. It is `aria-hidden`, and the text beside it says
  everything. [review]

### Spot illustrations

`Illustration` (`packages/ui/src/Illustration`) draws four spots, each on a 96-unit square, with the icon pen (non-scaling
strokes, a touch heavier than a glyph): the mark watching over simple tonal geometry (flat shapes of the ink at a
low opacity, never outlined), with the iris as the one thread element:

| `name`      | Scene                                                     | Use                                   |
| ----------- | --------------------------------------------------------- | ------------------------------------- |
| `empty`     | the eye over an empty tray                                | nothing here yet (EmptyState default) |
| `noResults` | the eye over two result rows, the second fainter          | a search or filter that found nothing |
| `offline`   | the eye over two machines whose link breaks in the middle | no connection                         |
| `welcome`   | the eye over a fresh sheet with its first two lines       | a first visit, an empty new space     |

- **EmptyState draws one by default** (`illustration`, default `empty`). Pass the spot that says why it is empty.
  [typecheck]
- **Small spaces use an icon instead:** a sidebar list or a narrow panel passes `icon` (a name for what is missing),
  which draws the compact sunken-circle state. [review]
- **Composition:** one spot per view; it sits above the title and is never wider than the title block. Sizes `sm`
  (4 rem), `md` (6 rem, the default) and `lg` (8 rem). [review]
- **Decorative** unless `label` is set: the title beside it says what it shows. [review]
- **Rebrands:** the spots are this brand's art (the eye is drawn by a helper in that file, from the mark's
  proportions). A rebrand redraws `packages/ui/src/Illustration/spots.ts`.

## Brand moments

| Where                               | What                                                                                                                                                                                                                                       | Switch                                       |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------- |
| The app's opening                   | `IntroSequence`: the large wordmark (the eye as the O) on a splash while the first page loads, then a 200 ms fade; the chat welcome's wordmark waits in an `IntroLanding` and fades in as the splash goes, so the eye is never drawn twice | `mascot.intro`, `mascot.introOnDeepLinks`    |
| The welcome screen, About           | `Wordmark size="lg"`: the eye as the O of CODE                                                                                                                                                                                             | `wordmark.eyeO` (brand file)                 |
| The not-found page                  | `EmptyState` `watcher`: it looks around once and rests                                                                                                                                                                                     | `mascot.moments` (off: the `noResults` spot) |
| An agent at work, a reply streaming | `Watcher`, `SwellIndicator`                                                                                                                                                                                                                | always                                       |

- **One per view, calm:** a brand moment is the view's one; outside work in progress nothing loops (chapter 06).
  [review]
- **Turning it off:** `mascot.intro: 'off'` removes the opening (no splash); `mascot.moments: false` puts the static
  spot back on the not-found page. The intro plays once per device by default (`'first-launch'`), once per launch
  with `'every-launch'`, never on a deep link unless `mascot.introOnDeepLinks`; dev and e2e builds play it only with
  `?intro`. Preview everything at `/__gallery?section=mascot`.

## Photography and imagery

The app shell uses no photography. The only images are user and server content: avatars (`Avatar` `src`) and
images inside messages. If a product built on the template adds imagery:

- SHOULD show real work and places in natural, even light, with plenty of negative space. Prefer cool, muted
  palettes that sit with the grey tonal schemes. [review]
- MUST NOT use stock clichés (handshakes, people pointing at screens), glossy "AI" gradients or glowing brains,
  or busy, high-contrast scenes. [review]
- MUST NOT put text over a photo. [review]
- MUST render images through the library: `Avatar` for people, and the markdown pipeline for message images.
  Raw `img` is library-only. [lint: local/restricted-elements]
- Every meaningful image needs a text alternative (below).

## Data visualisation

Use the library charts. They already apply every rule here.

| Need                                   | Component                                      |
| -------------------------------------- | ---------------------------------------------- |
| A trend over time (one or more series) | `LineChart` (`variant="area"` for a soft fill) |
| Values across categories, compared     | `BarChart` (`stacked` for parts of a total)    |
| Parts of a whole, few parts            | `DonutChart`                                   |
| A ranked list of values                | `BarList`                                      |
| A headline figure with its change      | `Stat` (with an optional trend)                |
| A tiny trend beside a figure           | `Sparkline` (decorative)                       |
| Progress towards a target              | `Meter`                                        |

- **Palette order:** series take `--color-chart-1`, `--color-chart-2`… in order (chapter 03). MUST NOT set chart
  colours any other way. [review]
- **Gridlines** are `--color-border` hairlines, and axis text is `--color-fg-subtle` at a small size. MUST NOT add
  heavier grids, frames or chart backgrounds. The chart sits on its `Tile`. [review]
- **Labels:**
  - series and category labels are data, rendered as given;
  - figures go through `formatValue()` with a `ValueFormat`, so a chart's axis, data table and headline agree;
  - axes shorten long numbers automatically. [review]
- **Accessibility:** every chart draws its marks `aria-hidden` and carries the same figures as a visually hidden
  data table, named by its `Tile` title. So every chart MUST sit in a `Tile` with a title. [review]
- **Restraint:** no 3D, no pie charts with many slices, no dual axes, no animation on load. More than six parts
  belong in a `BarList` or a `Table`. [review]

## 3D

3D is a tool for looking at something three-dimensional, never an ornament.

- MUST use 3D only when the thing itself is three-dimensional and the person needs to see it from several sides: a
  model file they opened, a product, a part, a space. Not for charts (2D on purpose, above), logos, hero art,
  backgrounds or loading states. [review]
- MUST render it through `Scene3D` or `ModelViewer` (`packages/ui/src/ThreeD`): the brand's lights and background, the
  rendering rules (on demand, never off screen), keys and Reset view, a fallback without WebGL. [review]
- MUST NOT move on its own under reduced motion, and SHOULD NOT move on its own at all: `autoRotate` is for a
  showcase the person opened, and stops as soon as they touch it. [review]
- MUST name it (`label`: what it is) and describe it (`description`: what it shows); the keys are added. A 3D view is
  never the only place a fact is given: a model's figures are in `ModelStats`, a file's in its details. [review]
- Recipe and performance rules: [add a 3D view](../recipes/add-a-3d-view.md).

## Patterns and textures

None. Whitespace is the texture. MUST NOT add background patterns, noise, grain, paper textures or decorative
gradients to any surface. [review]

## Graphics accessibility

- **Meaningful graphics: 3:1.** Anything a user must see to understand or operate (an icon without a text
  twin, a chart mark, a status dot that is the only cue) needs 3:1 against its background (WCAG 1.4.11).
  - Chart slots and the thread (`motif`) are checked at 3:1 on every surface. [brand:check]
  - Icons take the text inks, which are checked at 4.5:1.
- **Decorative graphics are `aria-hidden`.** This includes an `Icon` without `label`, the watcher itself (its label
  or the text beside it names the state), `Sparkline`, and the marks of every chart. [review]
- **Text alternatives:**
  - name the thing, not the picture: `Avatar` `label` is the person's name, and `BrandMark` is the app's name;
  - a standalone `Icon` `label` says what it means ("Error"), not what it shows ("Red circle");
  - MUST NOT write "image of" or "icon". [review]
- **Never colour alone** (chapter 03). [review]
- **Forced colours:** icons follow `currentColor`, so they take the system text colour. Fills you add MUST still
  show in forced colours. Test with the gallery in a forced-colours emulation. [review]
- **The person's settings reach graphics too:**
  - the watcher swaps without its morph and holds still, open, under `data-reduced-motion` (Settings ›
    Accessibility › Reduce motion, or the OS), and the intro's fade is opacity only;
  - graphics drawn with the colour tokens take the high-contrast set and each selectable theme;
  - a dot or check that is the only cue (`UnreadDot`, the selected `ThemeCard`) keeps its shape in forced colours
    (`forced-color-adjust: none` on the mark, tokens that map to system colours). [review]

## Export and format

For any glyph, logo or illustration that enters the repository:

- MUST be SVG. No PNG, JPEG or WebP for UI art. The raster app icons are generated from `brand/assets/icon.svg` by
  `pnpm brand:sync`, never drawn by hand. [brand:check]
- **Glyphs** are path data, not SVG files: one object per drawing in `packages/ui/src/Icon/glyphs/drawings.ts` with `paths`
  (each `{ d }` or `{ d, accent: true }`) and an optional `small`. `Icon` adds the `viewBox`, `fill="none"`,
  `stroke="currentColor"` and the round caps and joins; nothing else may be set. Coordinates are rounded to two
  decimals. [test: scripts/check-icons.test.ts]
- **No embedded raster** (`<image>`, `data:` images) anywhere. [review]
- **No active content.** The brand plugin rejects `<script>`, `<foreignObject>`, event handlers, `javascript:`
  URLs and DTD entities in brand art, so `pnpm dev` and every build fail on them.
  [test: tools/vite-plugin-brand/assets.test.ts]
- **Flatten and simplify:**
  - flatten transforms and groups where you can;
  - use one path per stroke;
  - remove editor metadata. [review]
- **Logo art** is the exception to `currentColor`. Its ink is baked in per scheme (`logo.svg`, `logo-dark.svg`),
  because it is shown as an image. [review]

## Recipe: adding a glyph

**A base-set glyph (the default for every new name):**

1. Add the semantic name, which describes the job, to `ICON_NAMES` in `packages/ui/src/Icon/names.ts`, above its `@gen`
   anchor.
2. Map it to a glyph from the base set in `ICON_GLYPHS` in `packages/ui/src/Icon/registry.ts`, above its anchor. That is the
   only file that may import the icon library. A missing mapping fails typecheck. [typecheck]
   [lint: restrict/icon-imports]
3. If it points along the reading direction, add it to `DIRECTIONAL_ICONS` in the same file.
4. Use it: `Icon name="…"`, or the `icon` prop of `Button`, `IconButton`, `NavItem` or `Menu`.
5. Check it on the gallery's icon contact sheet (`/__gallery`, Icons) at 16, 20 and 24 px in both themes, next to
   its neighbours. It must match their weight.
6. Run `pnpm check:static` and `pnpm test`.

**A brand glyph (brand moments only):**

1. Do the base-set steps first: the name keeps a base glyph as its fallback.
2. Draw it on the grid above, in the brand pen: straight lines and squared corners, at most four paths, at most one
   accent path (the thread: the one detail that says what it does).
3. Add the drawing to `DRAWINGS` in `packages/ui/src/Icon/glyphs/drawings.ts`, named by what it draws, with a one-line
   description. Add a `small` drawing if a detail blurs at 16 px.
4. Map the name to it in `BRAND_GLYPHS` (`packages/ui/src/Icon/registry.ts`), above its anchor.
5. Run `pnpm check:icons`. It checks the grid, the 2–22 keyline along every curve, stroke-only data, the path and
   accent limits, two-decimal coordinates, and that every `IconName` is mapped.
6. Review it on the contact sheet at 16, 20 and 24 px in light and dark, as a picky icon designer would: a 16 px
   detail that blurs into a dot or a scribble gets a `small` drawing. Then regenerate the gallery's icons
   baselines.

## The command line

The CLI draws the same brand in text, as a subtle terminal rather than a retro one: the default ink carries almost
everything, and red is the thread there too. Every sign comes from one table, `packages/cli/src/terminal/glyphs.ts`
(`GLYPHS`, with an ASCII twin for terminals that cannot draw them), and every colour from the brand file's
`terminal` block ([rebranding › The terminal](../rebranding.md#the-terminal)).

| Sign        | Means                                    | Painted                                             |
| ----------- | ---------------------------------------- | --------------------------------------------------- |
| `<●>`       | the mark (the tag eye) before the name   | corners dim in the default ink, the iris in the red |
| `ACME CODE` | the app name, in capitals (Acme Code)    | bold, the default ink                               |
| `▌`         | what you asked; the permission question  | muted for yours; red, down the whole question       |
| `▪`         | a step (▪ Read, then the path), a bullet | muted, the verb muted, the path in the default ink  |
| `∴`         | thinking, and the live "working" line    | muted                                               |
| `±`         | an edit's row, over its diff             | bold, the default ink                               |
| `✓` / `✕`   | done / failed                            | success / danger (`✕` in warning when cancelled)    |
| `│`         | a diff's and an output's gutter          | faint                                               |
| `□` `▪` `■` | a todo: open, in progress, done          | default / bold / muted                              |
| `›`         | the prompt                               | bold, the default ink                               |

- **The status bar** is labelled facts (MODEL, MODE, PROJECT, TOKENS, COST): each label muted in capitals (the
  terminal's version of the tracked table header), each value in the default ink.
- **The permission question** is a block with the red thread down its left edge, on a neutral fill: the label in
  capitals (ALLOW COMMAND), the exact line, then the keys in bold with their answers muted. The thread carries the
  urgency; the fill stays neutral.
- **A diff** shows its changed lines as `│ 41 −  old` and `│ 42 +  new`. On a 24-bit terminal each row is filled in
  its addition or deletion tint and the line stays in the default ink; at 256 colours or fewer the fill is dropped
  and the sign and the line take the colour instead.
- **The background.** The CLI asks the terminal (OSC 11) before the session starts, then reads the COLORFGBG variable. When
  neither says, it paints the `unknown` tones (mid tones that read on black and on white) and fills nothing.
- Red appears on the mark's iris, the permission thread and removals only. It is never the prompt, a heading, a
  link or a key.
