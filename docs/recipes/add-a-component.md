# Add a UI component

Features build their UI only from `packages/ui/src` exports. A new component belongs in the library, with its props, a
gallery specimen and a test, so every feature can use it and the gallery keeps it honest.

## Steps

1. **Check it does not exist.** Read [08 Components › Need X → use Y](../design-bible/08-components.md). Most
   needs are an existing component with a different prop. Use it if one fits.
2. **Run the generator:**

   ```sh
   pnpm new:component <Name> --category <category> [--section <name>] [--dir Chat] [--no-css]
   ```

   | Option             | Effect                                                                                                                                                                   |
   | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
   | `--category <c>`   | `actions`, `forms`, `overlays`, `feedback`, `layout`, `data` or `chat`: where its props go in `packages/ui/src/types.ts`, and its default gallery section.               |
   | `--section <name>` | An existing gallery section (`--category` is optional for one that implies it: `SECTION_CATEGORY` in `scripts/gen/new-component.ts`), or a new kebab-case one (created). |
   | `--dir Chat`       | Put it in a sub-folder: `packages/chat-ui/src/<Name>/`.                                                                                                                  |
   | `--no-css`         | No CSS module: a component that only composes other library components.                                                                                                  |

3. **Write the props** in `packages/ui/src/types.ts` (the generator put a stub in the category's region):
   - text props are `CopyText`, never `string`; icon props are `IconName`;
   - no `className`, `style` or `render` prop (`packages/ui/src/public-props.test.ts` fails);
   - the JSDoc says "Use when" and "Don't use when". [08 Components](../design-bible/08-components.md) is built from
     these notes.
4. **Write the component** in `packages/ui/src/<Name>/<Name>.tsx`. Native interactive elements only come from
   `packages/ui/src/primitives`; Base UI parts come from `@base-ui/react/<part>` and must be listed in
   `tests/setup/browser-deps.ts` above its `@gen:browser-deps-base-ui` anchor (`pnpm test` names any you miss).
5. **Style it** in `packages/ui/src/<Name>/<Name>.module.css` with tokens only (`var(--token)`), logical properties, inside
   `@layer components` ([03 Colour](../design-bible/03-color.md),
   [06 Shape, elevation and motion](../design-bible/06-shape-elevation-motion.md)).
6. **Fill the specimen** the generator added to the gallery section: every state the component has (default,
   disabled, error, loading, long text). Its copy goes in the section's block in
   `src/copy/en/gallery.ts`; the component's own copy (labels it draws itself) in `src/copy/en/ui.ts`.
7. **Look at it:** `pnpm dev`, open `/__gallery?section=<section>`; switch both themes and all three layouts; try
   keyboard only and 200% text.
8. **Regenerate the section's baselines** with the command the generator printed. It has this form:

   ```sh
   pnpm check:bundles && PW_PREBUILT=1 pnpm exec playwright test tests/e2e/gallery --project=chromium --update-snapshots -g "screenshot: <section> section"
   ```

To undo it: `pnpm component:remove <Name>`.

## Tests to add

- The generated `packages/ui/src/<Name>/<Name>.test.tsx`: extend it to every prop that changes behaviour, keyboard use and
  the accessible name.
- A browser test, `packages/ui/src/<Name>/<Name>.browser.test.tsx`, when it measures layout, moves focus or scrolls (real engine). Example:
  `packages/ui/src/Calendar/Calendar.browser.test.tsx`.
- The gallery section's screenshot baselines (step 8). The gallery e2e also runs axe and the `data-ui` check on
  the specimen.
- An interaction test in `tests/e2e/gallery/gallery.spec.ts` (a popup that opens, a key that moves focus) opens
  only its section: `openGallery(page, scenario, '<section>')`. The whole gallery takes many seconds to render and
  times out on a busy machine.

**Done when:** `pnpm verify` is green, and the tests above exist and pass.
