# 09 Accessibility

The target is WCAG 2.2 AA everywhere, in every state, theme and layout. Most of it is already done by the library
and checked by the test suites. Your job is to stay inside the library and not undo it. This chapter lists what
the codebase enforces today.

## Automated checks you inherit

| Check                                  | What it covers                                                                           | Where                                        |
| -------------------------------------- | ---------------------------------------------------------------------------------------- | -------------------------------------------- |
| axe (WCAG 2.0, 2.1, 2.2 A and AA tags) | every route × state × theme × layout in the e2e suites                                   | [test: tests/harness/a11y.ts]                |
| `data-ui` stamps                       | every `button`, `[role=button]` and `svg` outside message content comes from the library | [test: tests/harness/dataUi.ts]              |
| Focus never falls to `<body>`          | sampled every frame across whole flows                                                   | [test: tests/harness/focusSampler.ts]        |
| jsx-a11y strict                        | static ARIA and role mistakes in TSX                                                     | [lint: react/refresh-a11y]                   |
| Native elements only in the library    | no hand-made buttons, links, inputs, headings, images or tables in features              | [lint: local/restricted-elements]            |
| Contrast                               | every ink/surface pair in both schemes                                                   | [brand:check]                                |
| 200% text, 320 × 256 viewport, phone   | nothing scrolls sideways or spills out of its box; the thread keeps readable room        | [test: tests/e2e/reflow.spec.ts]             |
| Forced colours and reduced motion      | gallery specimens under emulation                                                        | [test: tests/e2e/gallery/gallery.spec.ts]    |
| No restylable props                    | features cannot break a component's focus ring or states                                 | [test: packages/ui/src/public-props.test.ts] |

- MUST NOT disable an axe rule without a comment in the spec saying why (the harness requires a reason per call).
  [review]
- New routes are picked up by the route matrices automatically: they come from the feature manifests. New states
  need a mock scenario so the suites can reach them. [review]

## Structure and names

- **One h1 per page,** drawn by the shell. Sections step down from h2 (chapter 04).
  [test: tests/e2e/shell/states.spec.ts]
- **Landmarks:**
  - the shell provides the skip link ("Skip to main content"), the `<nav>` and the `<main>`;
  - each `StateView` is a named region;
  - MUST NOT add landmarks that duplicate these. [review]
- **Every region, list and scroller that receives focus has a name:**
  - `StateView` `label`, `VirtualList` `label`, `Table` `label`;
  - `ScrollArea` with `focusable` and `label`. [typecheck] [review]
- **Every control has a visible label,** or for icon-only controls a `label` prop (chapter 07). Field labels are
  never replaced by placeholders. [typecheck]
- **Field help and errors are wired** to the field (`description`, `error` on `TextField` and the other form
  components; `SettingRow` `description`). Never put help text beside a field by hand. [review]

## Keyboard and focus

- **Everything works by keyboard alone.** Composite widgets (`VirtualList`, `Tabs`, `SegmentedControl`, `Menu`)
  have one tab stop and arrow keys inside, from the library. [review]
- **`tabIndex` is only ever -1 outside the primitives.** That is for programmatic focus targets such as the page
  h1. [lint: local/restricted-elements]
- **Focus moves on purpose:**
  - a route change moves focus to the new page's h1;
  - a dialog traps focus and returns it to its opener;
  - a `StateView` swap keeps focus in the region;
  - `ComposerAction` keeps focus across Send and Stop.
- **No other focus moves.** MUST NOT move focus in a feature except to the targets the architecture lists
  ([architecture › focus and announcements](../architecture/chat.md#focus-and-announcements)). [review]
- **The focus ring** comes from the library (`--focus-ring-width`, `--focus-ring-offset`, `--focus-ring-color`) and
  is checked at 3:1 on every surface. MUST NOT remove or restyle outlines. [brand:check]
- **Shortcuts:**
  - register them through `useShortcutRegistry()`, so they yield to dialogs, menus and IME composition;
  - expose them as `aria-keyshortcuts` on the control they trigger;
  - show them with `Kbd`. [review]

## Announcements

- **Speak state changes through `useAnnounce()`:** "Response complete", "Message copied", "Loaded 20 earlier
  messages". Use polite for outcomes, assertive only for failures. [review]
- **MUST NOT announce streamed or long content,** and MUST NOT make a streaming row a live region. A streaming
  item is `aria-busy`, and its outcome is announced once. [review]
- **Toasts have their own region** ("Status messages"). A toast is never the only place an error is shown when the
  page can show it in place. [review]

## Zoom, text size and reflow

- **Sizes scale with text.** Everything is sized in `rem` through tokens, and `px` is banned, so 200% text works
  everywhere. [stylelint: unit-disallowed-list]
- **Nothing scrolls sideways at 320 px** except the content of named, keyboard-scrollable regions (wide tables,
  code). [test: tests/e2e/reflow.spec.ts]
- **Truncate with care.** Only truncate text that is available in full elsewhere (chapter 04). Never truncate a
  control's label at 200% text: let it wrap. [review]
- **In-app zoom:** the native app zooms from 80% to 200% in fixed steps. The web build leaves zoom to the
  browser. [test: tests/e2e/shell/zoom.spec.ts]
- **Text size setting:** Settings › Accessibility scales every type token by a step of `TEXT_SIZES`, on top of the
  browser's text size. Every tab and the settings dialog MUST hold at the largest step: nothing scrolls sideways,
  nothing spills out of its box. [test: tests/e2e/shell/personalize.spec.ts]
- **Reading font:** a typeface drawn for legibility (the brand's `personalization.readingFont`) replaces the body
  and display faces while chosen. Use `--font-sans` / `--font-display`, never a family name, so it reaches your
  text. [stylelint: scale-unlimited/declaration-strict-value]

## Touch

- **Targets:** on coarse pointers every library pressable is at least `--layout-touch-target` square
  (WCAG 2.5.8). [review]
- **Nothing is hover-only.** Tooltips repeat a name the control already has. [review]

## Colour, contrast and forced colours

- **Contrast minimums and "never colour alone":** see [03 Colour](03-color.md). [brand:check]
- **High contrast** (Settings › Accessibility, or the OS's "increase contrast" while the setting is "System"):
  `data-high-contrast` swaps in a colour set derived from the theme that meets 7:1 for text and 4.5:1 for
  indicators. MUST use colour tokens only, so it reaches your component. [test: tests/node/personalize-tokens.test.ts]
- Without the setting (`personalize.accessibility` off), **`prefers-contrast: more`** strengthens borders and
  secondary inks automatically.
- **Underline links and a stronger focus ring** are settings too: links come from `Link`, focus rings from
  Pressable and `--focus-ring-width`, so both follow without extra code. [review]
- **Forced colours:**
  - every role maps to a system colour, and floating surfaces keep a transparent hairline that becomes visible;
  - charts fall back to one ink plus their legend and data table;
  - MUST NOT use `forced-color-adjust: none` outside `packages/ui/src`;
  - MUST check new visuals under forced-colours emulation. [review]

## Reduced motion

- **One signal:** `<html data-reduced-motion>` holds the person's choice (Settings › Accessibility: System, Reduce,
  Full), else the OS's, resolved before the first paint. Under it every duration token is zeroed and decorative
  loops become an opacity breath (chapter 06). MUST express all motion through the tokens so this keeps working.
  [review]
- MUST NOT write `@media (prefers-reduced-motion)` in `src/`, or match that query in script: it would ignore the
  person's choice. Select `:root[data-reduced-motion='true']`, or ask `prefersReducedMotion()` /
  `usePrefersReducedMotion()` (packages/ui/src/lib/motion.ts) in script. [stylelint: media-feature-name-disallowed-list]
  [lint: restrict/reduced-motion-query]
- "Full" keeps every animation even when the OS asks for less: never make reduced motion depend on the OS alone.
  [test: tests/e2e/shell/personalize.spec.ts]

## Help

- **Every page has help one keystroke away:** the "?" in its header opens the help center on the page's article
  (`help.contextual`). The help panel moves focus to each view's heading, and its search announces how many
  articles match. [test: tests/e2e/shell/help.spec.ts]
- **Feedback shows exactly what it sends:** diagnostics are opt-in and previewed verbatim (`DiagnosticsPreview`)
  before sending. [test: tests/unit/help/feedback.test.tsx]

## Right-to-left

- `app.locale` sets `<html dir>`; right-to-left scripts get `rtl`.
- **CSS is logical only:** `inline`/`block` properties, never left/right or top/bottom.
  [stylelint: local/logical-css]
- **Directional glyphs mirror** (`DIRECTIONAL_ICONS`). Chart axes and trends follow the reading direction too.
  [review]
- **Never put direction into copy** ("on the left"). Name the thing instead ("in the sidebar"). [review]

## Definition of done (accessibility)

A UI change is done when:

1. it uses only library components and tokens (`pnpm lint`, `pnpm lint:css`);
2. every new string is in the catalog, and every new control has a name (`pnpm typecheck`);
3. you looked at it in the gallery in light, dark, all three layouts, with reduced motion, with high contrast and
   at the largest text size (Settings › Accessibility);
4. `pnpm check:static` and `pnpm test` are green, and the e2e suites pass for any route you touched
   (`pnpm test:e2e`).
