# Add an overlay preset

The overlay kit has two kinds of overlay, each with a registry of presets. Pick the kind first with the decision
table in [10 Patterns › Overlays](../design-bible/10-patterns.md#overlays-intrusive-vs-non-intrusive):

- **`Popout`** (non-intrusive: the page stays usable). A preset is a `PopoutConfig` object in `POPOUT_PRESETS`
  (`packages/ui/src/Popout/presets.ts`): its engine, triggers, placement, arrow, size, light-dismiss rules, focus rules,
  Close button, phone behaviour, pinning, hover delays and `data-ui` stamp. Every floating part of the library
  reads its behaviour from there (Popover, Tooltip, HoverCard, Menu, ContextMenu, the mention and slash lists,
  Tour's coach marks).
- **`Modal`** (intrusive: blocks the page until it is answered). A preset is a builder in `MODAL_PRESETS`
  (`packages/ui/src/Modal/presets.ts`) that turns parameters into a `ModalConfig`; its name, parameters and result are
  typed in `ModalPresetMap` (`packages/ui/src/types.ts`), so `useModal().open('<name>', params)` returns a typed promise.

## How the kit fits together

- **Purpose:** one overlay system: anchoring (any element, a ref, a virtual box, a point), placement, layering,
  focus, dismissal, the phone fallback, pinning, and a queue so blocking modals never stack.
- **The foundation** (`packages/ui/src/Overlay`, internal): `packages/ui/src/Overlay/anchor.ts` (`anchorFromRect()`,
  `anchorFromPoint()`), `packages/ui/src/Overlay/placement.ts` (logical sides, collision modes, the `--space-2` gap),
  `packages/ui/src/Overlay/dismiss.ts` (light dismiss, the modal modes, the confirmation's policy),
  `packages/ui/src/Overlay/stack.ts` (the open overlays, `data-overlay-depth`), `packages/ui/src/Overlay/blocking-queue.ts` (one
  blocking modal at a time, by priority), `packages/ui/src/Overlay/inert.ts` (the page behind a Modal is inert).
- **Layers** are z tokens, never numbers: popouts on `--z-popover`, tooltips on `--z-tooltip`, modals on
  `--z-overlay`, pinned panels and edge sheets on `--z-drawer`. Within a layer the later portal paints on top.
- **Motion** comes from `packages/ui/src/primitives/popup-motion.module.css` and the duration tokens, which are zero under
  the root `data-reduced-motion` attribute: no overlay needs its own reduced-motion code.
- **Invariants:** a `required` Modal has no Escape, no backdrop dismissal and no Close button, and is an
  `alertdialog`; an AI or agent never opens one directly (`useAgentModal()` in `src/app/overlays/agent-modal.ts`
  refuses it unless `CAPABILITIES.overlays.agentRequiredModals` is on); every popup is named (its title, else its
  `label`); a popout that takes focus gives it back to its trigger.
- **Gotchas:** a pinned popout's panel renders where the `Popout` is mounted (it keeps its React context), so it
  closes when that component unmounts. A `manual` popout needs an `anchor` (or `handle.open(anchor)`), else it
  has nothing to point at. The heavy parts load on demand: the pinned panel (`packages/ui/src/Popout/PopoutPanel.tsx`) and
  the modal presets with their content (`packages/ui/src/Modal/presets.ts`, `packages/ui/src/Modal/content/`) are their own chunks;
  `confirm` (useConfirm) is built in `packages/ui/src/Modal/store.ts` so it never waits for a chunk.

## Steps: a Popout preset

1. **Is it a new preset?** Most needs are an existing preset with a field changed:
   `<Popout preset="info" config={{ size: 'md' }}>`. A feature that reuses its own variant keeps it as a
   constant: `const NOTE_PRESET = definePopoutPreset('form', { pin: 'float' })`, then `<Popout preset={NOTE_PRESET}>`.
2. **Add the name** to the `PopoutPresetName` union in `packages/ui/src/types.ts`.
3. **Add the config** to `POPOUT_PRESETS` in `packages/ui/src/Popout/presets.ts`, above the `// @gen:popout-presets`
   anchor: spread the file's base config and set only what differs, with a JSDoc line saying what it is for. The registry is
   `satisfies Readonly<Record<PopoutPresetName, PopoutConfig>>`, so a missing or misspelled preset is a compile
   error.
4. **Choose the engine:** `popover` for content (the default), `menu` for a list of `MenuItemSpec` actions. The
   `tooltip`, `preview` and `suggest` engines belong to Tooltip, HoverCard and the inline suggestion lists.
5. **Pick the rules** with the decision table: what opens it (`triggers`), what closes it (`dismiss`), whether
   focus moves in (`initialFocus`: no for hints and AI output), whether it becomes a bottom Sheet on phones
   (`phone`), whether it can be pinned (`pin`).
6. **Add it to the playground** in `src/features/dev-gallery/sections/overlay-playground.tsx` (its list of
   presets, and their copy under `gallery.overlayPlayground.popout.presets`).

## Steps: a Modal preset

1. **Type it** in `ModalPresetMap` (`packages/ui/src/types.ts`): `'<name>': { params: {…}; result: … }`.
2. **Build it** in `MODAL_PRESETS` (`packages/ui/src/Modal/presets.ts`), above `// @gen:modal-presets`: return a
   `ModalConfig` with its `actions` (a `value` each, or `submit: true` for a form), its `dismiss` mode, its
   `dismissValue` (what Escape, the backdrop or Close answer, when the mode allows them) and its `priority`.
3. **Content with state** (a field, a form, an agreement) is a component taking `ModalContentProps` in
   `packages/ui/src/Modal/content/`: it calls `setReady(true)` to enable the `needsReady` actions, renders a `Form` with
   `formId` for a `submit` action, and calls `resolve(value)` to answer.
4. **Words** the preset draws itself go under `ui.modal` in `src/copy/en/ui.ts`; everything else is a parameter.
5. **Add a button** for it to the playground's Modal presets specimen.

## Tests to add

- `packages/ui/src/Popout/Popout.test.tsx` or `packages/ui/src/Modal/Modal.test.tsx`: the preset's defaults, how it opens, what
  closes it (Escape, an outside press or the backdrop, Close) and where focus goes.
- `tests/e2e/shell/overlays.spec.ts`: open it in the playground and run axe on it (`a11y.expectNoViolations()`);
  the spec runs on chromium, pixel (the phone sheet) and text-200-compact.
- A browser test (`packages/ui/src/Popout/Popout.browser.test.tsx`) when it measures layout or timing.

**Done when:** `pnpm verify` is green, and the tests above exist and pass.
