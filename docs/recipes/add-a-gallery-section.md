# Add a gallery section

The gallery (`/__gallery`, dev and e2e builds only) shows every library component in each state. It is the
visual-regression and accessibility target: each section gets its own screenshot test per theme. Add a section
when a group of components or a pattern needs its own baseline.

## The quick way: with a new component

`pnpm new:component <Name> --category <c> --section <new-name>` creates the section along with the component
([add-a-component](add-a-component.md)). `pnpm component:remove <Name>` deletes the section again once it is empty.

## By hand: a section without a new component

1. **Pick the name.** Kebab-case, unique among the `name="…"` values of `GallerySection` in
   `src/features/dev-gallery/sections/` (example: `release-notes`).
2. **Create** `src/features/dev-gallery/sections/<name>.tsx`. Copy the shape of a small one such as
   `src/features/dev-gallery/sections/states.tsx`: export a section component (for `release-notes`,
   ReleaseNotesSection) that renders
   `<GallerySection name="<name>" title={t('gallery.sections.<camelName>')}>` with one `Specimen` per example, and
   keep a `{/* @gen:specimens:<name> */}` anchor as its last child.
3. **Register it** in `src/features/dev-gallery/GalleryPage.tsx`: the import above `// @gen:section-imports`, the
   element above `{/* @gen:sections */}`.
4. **Write its copy** in `src/copy/en/gallery.ts`: the title above `// @gen:section-titles`, and a block for its
   specimens' captions and sample text above `// @gen:gallery-copy` (with its own
   `// @gen:gallery-copy:<name>` anchor inside, like the existing blocks).
5. **Add the screenshot test:** the name in the SECTIONS list of `tests/e2e/gallery/gallery.spec.ts`, above
   `// @gen:gallery-sections`.
6. **Look at it:** `pnpm dev`, open `/__gallery?section=<name>` (`?section=` renders only that section; `a,b` renders
   those two), in both themes and all three layouts.
7. **Create its baselines:**

   ```sh
   pnpm check:bundles && PW_PREBUILT=1 pnpm exec playwright test tests/e2e/gallery --project=chromium --update-snapshots -g "screenshot: <name> section"
   ```

   Commit the new files under `tests/e2e/gallery/gallery.spec.ts-snapshots/`.

## Tests to add

The section's screenshot baselines (step 7). The gallery spec also runs axe, the `data-ui` check, forced colours
and reduced motion over it; nothing else to write.

**Done when:** `pnpm verify` is green, and the baselines are committed.
