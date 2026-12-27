# Add an icon

Features name icons by their **job** (`IconName`: `newChat`, `routeLab`), never by their picture. Only
`packages/ui/src/Icon/registry.ts` maps a name to a drawing. There are two kinds of drawing:

| Kind               | When                                                                    | Drawn by                                               |
| ------------------ | ----------------------------------------------------------------------- | ------------------------------------------------------ |
| **Base-set glyph** | Every new name. The default.                                            | the icon library (`lucide-react`)                      |
| **Brand glyph**    | Brand moments only: tabs, send, new chat and the like. Never a utility. | a drawing in `packages/ui/src/Icon/glyphs/drawings.ts` |

The full rules (grid, keylines, stroke, metaphors, when to show a label): [07 Graphics](../design-bible/07-graphics.md).

## A base-set glyph

1. **Name it by its job** and add the name to `ICON_NAMES` in `packages/ui/src/Icon/names.ts`, above its `@gen` anchor.
2. **Map it** in `ICON_GLYPHS` in `packages/ui/src/Icon/registry.ts`, above `// @gen:icon-glyphs`. Import the glyph from
   `lucide-react` above `// @gen:icon-imports`; this is the only file that may import it. A missing mapping fails
   typecheck.
3. **Direction:** if it points along the reading direction (back, next, reply), add it to `DIRECTIONAL_ICONS` in
   the same file, so it mirrors in right-to-left text.
4. **Use it:** `<Icon name="…">`, or the `icon` prop of `Button`, `IconButton`, `NavItem` or `Menu`. An icon-only
   control is an `IconButton` with a `label`.
5. **Check it:** `pnpm check:icons`, then the gallery's icon sheet (`/__gallery?section=icons`) at 16, 20 and 24 px
   in both themes, next to its neighbours.

## A brand glyph

Do the base-set steps first: the name keeps its base glyph as the fallback. Then follow
[07 Graphics › Recipe: adding a glyph](../design-bible/07-graphics.md#recipe-adding-a-glyph): draw it on the 24 grid,
add it to `DRAWINGS` in `packages/ui/src/Icon/glyphs/drawings.ts`, map the name in `BRAND_GLYPHS` above
`// @gen:brand-glyphs`, and run `pnpm check:icons` (grid, 2–22 keyline, stroke-only, at most four paths, one accent
path, two decimals).

## Tests to add

- `pnpm check:icons` (part of `pnpm check:static`) covers the mapping and the drawing rules.
- Regenerate the gallery's icon baselines, because the sheet shows every name:

  ```sh
  pnpm check:bundles && PW_PREBUILT=1 pnpm exec playwright test tests/e2e/gallery --project=chromium --update-snapshots -g "screenshot: icons section"
  ```

**Done when:** `pnpm verify` is green, and the icon baselines are committed.
