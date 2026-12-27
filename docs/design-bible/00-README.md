# Design bible

How this app looks, reads, moves and behaves, written as rules you can follow literally. It is for anyone who
extends or rebrands the template: people and coding agents alike.

## Golden rules

1. Brand values live only in `brand/brand.config.ts`. CSS uses `var(--token)`; TS/TSX never holds a raw design value.
2. Build UI only from `packages/ui/src` exports. Never pass `className`/`style`; never render native controls in a feature.
3. Every visible string comes from the copy catalog through `t()`. Never concatenate; never type the app's name.
4. Every fetched section renders through `StateView`, with all four states: loading, error, empty, success.
5. One page = one `ShellPage` (or `ShellHeader`) = one h1. Sections step down from h2.
6. One accent moment per view: at most one accent-filled action. Everything else is ink, tint or whitespace.
7. Colour never carries meaning alone: pair it with words, an icon or a shape.
8. Motion is breath: duration and easing tokens only, calm curves, and the view still works with reduced motion.
9. Icons come from `Icon` by semantic name. An icon-only control is an `IconButton` with a `label`.
10. Check both schemes, all three layouts and 200% text in the gallery. Keep `pnpm check:static` and `pnpm test` green.

## Chapters

| Chapter                                                        | Read it when you…                                                                              |
| -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| [01 Principles](01-principles.md)                              | need to make a judgement call the other chapters do not cover                                  |
| [02 Voice and copy](02-voice-and-copy.md)                      | write any visible or announced text, or add a copy key                                         |
| [03 Colour](03-color.md)                                       | pick a colour token, a tone or a chart colour                                                  |
| [04 Typography](04-typography.md)                              | set text size, weight or a heading level                                                       |
| [05 Space and layout](05-space-and-layout.md)                  | lay out a page, a list-detail view, a dashboard or a dialog                                    |
| [06 Shape, elevation and motion](06-shape-elevation-motion.md) | round a corner, lift a surface or animate anything                                             |
| [07 Graphics](07-graphics.md)                                  | touch the logo, icons, illustration, imagery or charts                                         |
| [08 Components](08-components.md)                              | need a UI element: find which library component does it                                        |
| [09 Accessibility](09-accessibility.md)                        | check a change is usable by keyboard, screen reader, zoom and touch                            |
| [10 Patterns](10-patterns.md)                                  | build a page or an interaction: page types, states, forms, confirmations, panels, capabilities |
| [11 Apps](11-apps.md)                                          | make or change an app, a block type, the builder, sharing, code apps, apps in the chat         |

The bible says how things look and read. How to make each kind of change, step by step, is in the
[recipes](../recipes/README.md); how code must behave (performance, stability, security, tests) is in the
[coding standards](../coding-standards.md). `pnpm check:docs` checks those too.

## How to use it

- **Rules use RFC 2119 words.** MUST and MUST NOT are hard rules. SHOULD means "do this unless you can say why
  not, in the commit message". MAY is a free choice.
- **Each rule names its enforcement** in a tag at the end:

  | Tag                 | Meaning                                                                       |
  | ------------------- | ----------------------------------------------------------------------------- |
  | `[lint: rule]`      | ESLint fails (`pnpm lint`). The rule name is in `eslint.config.js`.           |
  | `[stylelint: rule]` | Stylelint fails (`pnpm lint:css`). The rule name is in `stylelint.config.js`. |
  | `[typecheck]`       | TypeScript fails (`pnpm typecheck`): the prop or key does not exist.          |
  | `[test: path]`      | A test fails (`pnpm test`, or the Playwright suites in `tests/e2e`).          |
  | `[brand:check]`     | `pnpm brand:check` fails: contrast, generated-file drift or a brand literal.  |
  | `[review]`          | Nothing automatic catches it. A reviewer (or you) must.                       |

  A `[review]` rule is just as binding. It only means that you are the check.

- **Planned items are marked `(planned)`.** They describe what a later wave adds (new components, brand glyphs).
  Do not import or reference them until they exist.
- **The gallery shows every rule in practice.** Run `pnpm dev` and open `/__gallery`: every library component in
  both themes and every layout. Its sections live in `src/features/dev-gallery/sections/`.

## Precedence

When two sources disagree, the higher one wins:

1. **Lint, typecheck, tests and `pnpm brand:check`.** If the tooling rejects it, it is wrong, whatever a document
   says. Never silence a rule to follow the bible; fix the bible instead.
2. **This bible.**
3. **The other docs** ([architecture](../architecture/README.md), [rebranding](../rebranding.md)) for how things work
   inside.
4. **Taste.** Use it only where none of the above decides.

If you find the bible contradicting the code, the code is the truth today. Raise the contradiction; do not copy it.

## Values versus usage

- **Brand VALUES live only in `brand/brand.config.ts`.** Hex colours, font families, sizes, radii, durations and
  breakpoints are all there, and nowhere else. `pnpm brand:check` fails if a brand colour, font name or the app
  name appears in any other file, this bible included. [brand:check]
- **This bible explains USAGE:** which token for which job, when to use which component, how copy reads. It names
  tokens and roles, never their values.
- **So a rebrand edits the config, not the bible.** Change `brand/brand.config.ts`, run `pnpm brand:sync` and
  `pnpm brand:check`, then look at the gallery. See [rebranding](../rebranding.md).
- **To try a look before committing to it,** open `/__gallery?tune`: a live panel retunes colours, type, shape and
  motion with the contrast check running, and saves the result as a variant in `brand/variants/`. See
  [rebranding › Experimenting with designs](../rebranding.md#experimenting-with-designs).
- **Exception: the brand's motifs.** The tag eye, the watcher and the spot illustrations are this brand's art (chapter 07).
  A rebrand that replaces them SHOULD also rewrite the illustration section of
  [07 Graphics](07-graphics.md). [review]

## Generated sections and the reference check

- **Generated regions.** Parts of this bible are generated from the brand contract: the colour-role table, the
  scales and the token lists. They sit between `<!-- GENERATED:name -->` and `<!-- /GENERATED -->` markers.
  - MUST NOT be edited by hand. Run `pnpm docs:gen` to rewrite them.
  - Their "use for" notes live in `scripts/lib/design-bible-usage.ts`. Each map there is keyed by a brand type, so
    adding a role or a step to `brand/types.ts` fails typecheck until its usage is written. [typecheck]
- **The reference check.** `pnpm check:docs` (part of `pnpm check:static`) fails when the bible names something
  that does not exist. It also fails when a generated region is stale. It checks these references:
  - a backticked token, such as `--color-accent`;
  - a backticked path, such as `packages/ui/src/index.ts`;
  - a backticked script, such as `pnpm test`;
  - a backticked identifier, such as `StateView` or `useAnnounce()`;
  - the rule names in `[lint: …]` and `[stylelint: …]` tags, and the path in a `[test: …]` tag;
  - relative links.
- **Write `(planned)` on the same line** to skip a reference to something not yet built. The checker is
  `scripts/check-docs.ts`.

## Token index

Every design token the generated stylesheet declares. Stylelint accepts exactly these names in `var()`.
[stylelint: local/known-token]

<!-- GENERATED:token-index -->

_Generated by `pnpm docs:gen` from the brand contract. Do not edit by hand._

- **color**: `--color-bg`, `--color-surface`, `--color-surface-raised`, `--color-surface-sunken`, `--color-border`, `--color-border-strong`, `--color-fg`, `--color-fg-muted`, `--color-fg-subtle`, `--color-accent`, `--color-accent-fg`, `--color-accent-subtle`, `--color-danger`, `--color-danger-fg`, `--color-danger-subtle`, `--color-success`, `--color-success-subtle`, `--color-warning`, `--color-warning-subtle`, `--color-focus-ring`, `--color-selection`, `--color-overlay`, `--color-scrollbar-thumb`, `--color-scrollbar-thumb-hover`, `--color-scrollbar-track`, `--color-message-user`, `--color-message-user-fg`, `--color-message-assistant`, `--color-code-bg`, `--color-code-fg`, `--color-motif`, `--color-syntax-keyword`, `--color-syntax-built-in`, `--color-syntax-type`, `--color-syntax-literal`, `--color-syntax-number`, `--color-syntax-string`, `--color-syntax-regexp`, `--color-syntax-symbol`, `--color-syntax-function`, `--color-syntax-title`, `--color-syntax-params`, `--color-syntax-variable`, `--color-syntax-attr`, `--color-syntax-property`, `--color-syntax-tag`, `--color-syntax-selector`, `--color-syntax-comment`, `--color-syntax-meta`, `--color-syntax-punctuation`, `--color-syntax-operator`, `--color-syntax-addition`, `--color-syntax-deletion`, `--color-syntax-section`, `--color-syntax-link`, `--color-chart-1`, `--color-chart-2`, `--color-chart-3`, `--color-chart-4`, `--color-chart-5`, `--color-chart-6`, `--color-accent-hover`, `--color-accent-active`, `--color-danger-hover`, `--color-danger-active`, `--color-surface-hover`, `--color-surface-active`, `--color-surface-raised-hover`, `--color-surface-raised-active`, `--color-surface-sunken-hover`, `--color-surface-sunken-active`, `--color-message-user-hover`, `--color-message-user-active`
- **font**: `--font-sans`, `--font-mono`, `--font-display`
- **font-size**: `--font-size-xs`, `--font-size-sm`, `--font-size-md`, `--font-size-lg`, `--font-size-xl`, `--font-size-2xl`, `--font-size-3xl`
- **line-height**: `--line-height-xs`, `--line-height-sm`, `--line-height-md`, `--line-height-lg`, `--line-height-xl`, `--line-height-2xl`, `--line-height-3xl`
- **font-weight**: `--font-weight-regular`, `--font-weight-medium`, `--font-weight-semibold`, `--font-weight-bold`, `--font-weight-heavy`
- **letter-spacing**: `--letter-spacing-tight`, `--letter-spacing-normal`, `--letter-spacing-wide`
- **space**: `--space-0`, `--space-0_5`, `--space-1`, `--space-1_5`, `--space-2`, `--space-3`, `--space-4`, `--space-5`, `--space-6`, `--space-8`, `--space-10`, `--space-12`, `--space-16`
- **radius**: `--radius-none`, `--radius-sm`, `--radius-md`, `--radius-lg`, `--radius-xl`, `--radius-full`, `--radius-inline`, `--radius-control`, `--radius-field`, `--radius-container`, `--radius-message`, `--radius-overlay`, `--radius-panel`, `--radius-pill`
- **shadow**: `--shadow-sm`, `--shadow-md`, `--shadow-lg`
- **duration**: `--duration-fast`, `--duration-base`, `--duration-slow`
- **easing**: `--easing-standard`, `--easing-emphasized`, `--easing-exit`, `--easing-glide`
- **loop**: `--loop-drift`, `--loop-breath`
- **z**: `--z-sticky`, `--z-drawer`, `--z-overlay`, `--z-popover`, `--z-toast`, `--z-tooltip`
- **icon-size**: `--icon-size-sm`, `--icon-size-md`, `--icon-size-lg`
- **icon**: `--icon-stroke`
- **focus-ring**: `--focus-ring-width`, `--focus-ring-offset`, `--focus-ring-color`
- **scrollbar**: `--scrollbar-size`
- **layout**: `--layout-nav-rail-width`, `--layout-sidebar-width`, `--layout-content-max-width`, `--layout-header-height`, `--layout-bottom-tabs-height`, `--layout-composer-max-height`, `--layout-history-loader-height`, `--layout-touch-target`, `--layout-panel-gap`, `--layout-min-row`

<!-- /GENERATED -->
