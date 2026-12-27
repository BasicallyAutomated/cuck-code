# Add an app block type

A block app is a document of preset blocks (`AppDocument`, in `src/api/contract/app-document.ts`). The block library
has one source of truth, the spec table `APP_BLOCK_SPECS`: the validator (`validateAppDocument`), the JSON Schema
the model gets (`appDocumentJsonSchema()`, `appToolDefinitions()`) and the builder's properties panel
(`AppPropertiesPanel`) all read it. A new block type is a spec entry, a library component and one registry entry.
Rules for what a block may do: [11 Apps](../design-bible/11-apps.md).

## Steps

1. **The type.** In `src/api/contract/app-document.ts`, add an interface for the block (`readonly id: string`,
   `readonly type: '<type>'` and its properties; text is data, references to collections, fields and variables are
   ids) and add it to the `AppBlock` union. Keep every property optional that has a sensible default.
2. **The spec.** Add its entry to `APP_BLOCK_SPECS` in the same file: `describe` (one line for the model and the
   builder), `container` (it holds other blocks), and one `props` entry per property with its `AppPropSpec` kind
   (`text`, `enum`, `boolean`, `imageUrl`, `collection`, `field`, `fields`, `variable`, `measure`, `value`,
   `action`, `format`, `children`, `tabs`), `optional`, and its `describe` line. The `satisfies` clause makes a
   missing type a compile error.
3. **Validation.** `validateAppDocument` (`src/api/contract/app-validate.ts`) checks the new block from its spec:
   unknown properties, required ones, text lengths, enums, and collection, field and variable references. Only a
   new prop kind (or a rule across properties, like a form's required fields) needs code there, in `checkBlock`.
   The JSON Schema (`src/api/contract/app-tools.ts`) derives from the spec too; a new prop kind needs its case in
   `propSchema`.
4. **The component.** Make the renderer a library part:

   ```sh
   pnpm new:component App<Name>Block --category data --section apps --dir Apps --no-css
   ```

   Its props are `AppBlockProps<App<Name>Block>` (`block`); everything else comes from `useAppRuntime()`: records
   (`AsyncState`, render them through `StateView` for the four states), variables (`value`, `setValue`,
   `evaluate`), the record actions (null when the app is read-only) and `headingLevel`. Build it only from library
   components; a block that holds others renders `AppBlockList`. Text the block draws itself goes under `ui.apps`
   in `src/copy/en/ui.ts`; text from the document is data (`dataText()` where a library prop wants catalog text).

5. **The registry.** Add one entry to `APP_BLOCKS` in `packages/ui/src/Apps/registry.ts`: `component`, `icon` (a name from
   `packages/ui/src/Icon/names.ts`; [add an icon](add-an-icon.md) if none fits), `label` (a `ui.apps.blocks.*` key) and
   `create` (the block the builder adds, wired to the document's first collection or variable when it needs one).
   The mapped type makes a missing entry a compile error.
6. **The builder.** The properties panel lists the new block's properties from the spec, each through
   `AppPropertyField`. Name each new property in `ui.apps.properties.names` (`src/copy/en/ui.ts`); an `enum`
   property's values need labels in `optionLabel` (`packages/ui/src/Apps/AppPropertyField/AppPropertyField.tsx`), and a new
   prop kind needs its editor there.
7. **The outline.** Say what tells two blocks of the type apart in `blockDetail` (`packages/ui/src/Apps/describe.ts`).
8. **Mock data.** Use the block in one mock document (`src/mocks/apps.mock.ts` or `src/mocks/app-replies.mock.ts`),
   so every renderer is exercised and the model's examples cover it.
9. **Gallery.** Add the block to the sample app (`src/features/dev-gallery/sections/apps-sample-data.ts`) and a
   specimen in `src/features/dev-gallery/sections/apps.tsx` (`SampleApp` with its id).
10. **Docs.** Add its row to the Apps table of [08 Components](../design-bible/08-components.md#apps), then run
    `pnpm contract:openapi` (the document's schema in `docs/openapi.json` derives from the spec).

## Render a type your own way

A team that wants a block to look different does not edit the library's renderer: it passes its own registry to
`AppView` (and `AppBuilder`), `{ ...APP_BLOCKS, chart: { ...APP_BLOCKS.chart, component: MyChartBlock } }`, built
from library parts like the original.

## Tests to add

- The component's test (`packages/ui/src/Apps/App<Name>Block/App<Name>Block.test.tsx`): render it through TestApp from
  `tests/unit/ui/apps-fixtures.tsx` (an `AppView` of a small app with records) and check what it shows, its states
  and its actions.
- Validator cases in `tests/unit/api/app-document.test.ts`: a valid block, each refusal with its path and code.
  "Every block type is used by some mock document" fails until step 8 is done.
- Regenerate the `apps` gallery section's baselines:

  ```sh
  pnpm check:bundles && PW_PREBUILT=1 pnpm exec playwright test tests/e2e/gallery --project=chromium --update-snapshots -g "screenshot: apps section"
  ```

**Done when:** `pnpm verify` is green, and the tests above exist and pass.
