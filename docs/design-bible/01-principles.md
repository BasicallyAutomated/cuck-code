# 01 Principles

The brand direction is **Updraft**: relaxed, breathing, airy, flowing; flight over water and sky. Think of a calm
beach, or a quiet therapy room: soft contrast (within the WCAG minimums), lots of air, nothing shouting. Every
principle below has concrete consequences. When a rule elsewhere does not decide a case, decide it with these.

## 1. Calm over clever

The app is a quiet place to think. It never competes with the user's content for attention.

- MUST NOT use attention tricks: pulsing badges, shaking fields, confetti, autoplaying media, countdowns. [review]
- MUST NOT use exclamation marks, all-caps shouting or urgency words ("Hurry", "Don't miss") in copy. [review]
- SHOULD solve a problem with an existing pattern before inventing one. A new interaction pattern needs a reason
  that the user would notice. [review]
- Errors are calm too: say what happened and what to do, in the regular ink with a toned icon (`ErrorState`,
  `Callout`). Red fills are only for destructive buttons (`Button variant="danger"`). [review]

| Do                                                     | Don't                                          |
| ------------------------------------------------------ | ---------------------------------------------- |
| "Couldn’t load your documents" with a Try again button | "ERROR! Failed to fetch documents!!" in red    |
| The swell rolling quietly while a reply streams        | A spinner, a progress bar and a toast together |

## 2. Air and whitespace

Space is the brand's texture. Surfaces float on a soft sky instead of being boxed in by lines.

- MUST take every gap and padding from the space scale (`gap`/`padding` props or `--space-*`).
  [stylelint: scale-unlimited/declaration-strict-value] [typecheck]
- SHOULD separate groups with space and elevation, not dividers. Use `Divider` only between items of one list or
  menu, never to fence off sections. [review]
- SHOULD prefer the larger of two plausible steps: when in doubt, `--space-4` over `--space-3`. [review]
- MUST NOT add background patterns, textures or decorative gradients to surfaces (chapter 07). The library's
  functional fades (the header's scroll fade, an area chart's fill) are the only gradients. [review]
- Reading text keeps a comfortable measure: `--layout-content-max-width` (chapter 04). [review]

## 3. One accent moment per view

The accent is the lantern in the room. If everything glows, nothing does.

- MUST show at most **one accent-filled control** per view: the primary `Button` or the `ComposerAction`. A dialog
  is its own view and may have its own primary button. [review]
- MAY use the accent as a small ink cue (links, the current nav pill, the selected-row tick, the small
  eye signature beside a reply). These are cues, not fills. [review]
- MUST NOT use `--color-accent` as a large background, a heading colour or a decorative stripe. [review]
- Secondary actions use `variant="secondary"` or `variant="ghost"`. [review]

| Do                                                        | Don't                                     |
| --------------------------------------------------------- | ----------------------------------------- |
| One primary "Run suite"; "Show results" as a ghost button | Every card with its own primary button    |
| Accent links in running text                              | An accent-coloured page title or a banner |

## 4. Motion as breath

Things arrive and settle like a bird catching an updraft. Nothing jumps, flashes or loops for decoration.

- MUST animate only with `--duration-*`, `--easing-*` and `--loop-*` tokens. [stylelint: scale-unlimited/declaration-strict-value]
- MUST keep the view fully usable with reduced motion. The tokens zero every duration there; a loop that only
  breathes in opacity may stay (chapter 06). [review]
- SHOULD animate opacity and transform only, never layout (width, height, top). [review]
- MUST NOT add looping motion except to show ongoing work: the streaming swell, the spinner, the skeleton pulse.
  [review]

## 5. Content first

The conversation, the document, the figure: the user's content is the hero, and chrome recedes.

- Assistant replies sit open on the page, without a bubble. Only the user's own message has a bubble
  (`--color-message-user`). [review]
- MUST put the page title in the shell header and the content right under it. No hero banners or marketing blocks
  inside the app. [review]
- SHOULD show at most one row of page actions (`ShellHeader` `actions`). Rare actions go in a `Menu`. [review]
- Server data (titles, chart labels) renders as given. Only the app's own words come from the catalog
  (chapter 02). [review]

## 6. Accessible by default

Accessibility is not a mode. The calm look is only acceptable because every contrast pair still meets WCAG AA.

- MUST pass axe on every route, in every state, theme and layout. [test: tests/harness/a11y.ts]
- MUST meet the contrast minimums that `pnpm brand:check` enforces (chapter 03). Soft contrast never goes below
  them. [brand:check]
- MUST work by keyboard alone, at 200% text, at 320 px wide, with forced colours and with reduced motion
  (chapter 09). [test: tests/e2e/reflow.spec.ts]
- MUST NOT convey anything by colour alone (chapter 03). [review]

## 7. One system, two schemes

Light (dawn haze) and dark (night sky) are one colour scheme seen at two times of day, not two designs.

- MUST give every colour role both a light and a dark value, from the same palette family. Never pair one
  direction's light mode with another's dark mode. [brand:check] [review]
- MUST NOT branch on the theme in feature code or feature CSS. Tokens switch by themselves through
  `light-dark()` in the generated stylesheet. [stylelint: function-disallowed-list]
- SHOULD check every visual change in both schemes in the gallery (`/__gallery`). [review]

## 8. Template first

This is a template that other teams rebrand and extend. A rule that only works for today's brand is a bug.

- MUST keep brand values in the config and usage in code: a rebrand edits one file. [brand:check]
- MUST keep features removable: a feature never imports another feature. [lint: local/feature-boundaries]
- SHOULD write a new pattern once, in the library, rather than twice in features (chapter 08). [review]
