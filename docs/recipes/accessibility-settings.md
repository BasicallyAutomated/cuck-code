# Accessibility settings: how tokens respond

**Settings › Accessibility** (capability `personalize.accessibility`) lets each person reduce motion, raise the
contrast, enlarge text, switch to a reading font (`personalize.readingFont`), underline links and strengthen the
focus ring. None of it is component code: each choice becomes one attribute on `<html>`, and the generated tokens
answer it. So every screen, the gallery and every component you add follow without a line of extra code, as long as
they use the tokens.

## The chain

1. The choices are one record, `Personalization` in `config/personalize.ts`, stored on the device as raw JSON
   (`STORAGE_KEYS.personalize`) and, with `personalize.sync`, in the person's account
   (`GET /v1/settings/display` and its PATCH).
2. **theme-boot** (`tools/vite-plugin-brand/theme-boot.ts`), a classic script that runs before any stylesheet,
   reads the record and sets the attributes, so the first paint is already right (no flash).
3. `PersonalizeController` (`src/theme/personalize-controller.ts`) applies every later change, follows the OS for
   the "System" choices, and loads the reading font when it is chosen.
4. The brand plugin generates the CSS each attribute selects (`tools/vite-plugin-brand/personalize.ts`).

| Choice          | Attribute                     | What responds                                                       |
| --------------- | ----------------------------- | ------------------------------------------------------------------- |
| Reduce motion   | `data-reduced-motion="true"`  | every `--duration-*` and `--loop-drift` become 0                    |
| High contrast   | `data-high-contrast="true"`   | every colour token: the high-contrast set derived from the theme    |
| Text size       | `data-text-size="<step>"`     | every `--font-size-*` and `--line-height-*`, times the step's scale |
| Reading font    | `data-font="reading"`         | `--font-sans` and `--font-display`                                  |
| Underline links | `data-underline-links="true"` | the library's links (a heavier, always-on underline)                |
| Focus ring      | `data-focus-emphasis="true"`  | `--focus-ring-width` and `--focus-ring-offset`, doubled             |

## Reduced motion: one signal

`data-reduced-motion` is always set, in every build: the person's choice (System, Reduce, Full), else the OS. It is
the only reduced-motion signal:

- duration tokens are already 0 under it, so a transition or animation built on them stops by itself;
- a rule that must do more (stop an infinite loop, swap it for the opacity breath) selects
  `:root[data-reduced-motion='true']`; stylelint refuses the `prefers-reduced-motion` media query in `src/`,
  because it would ignore the person's choice;
- script-driven animation asks `prefersReducedMotion()` (`packages/ui/src/lib/motion.ts`).

The mascot follows the same tokens and selectors, so it holds still too.

## High contrast: a derived set

The high-contrast colours are not hand-written: `deriveHighContrast` pushes every ink towards black (by day) or
white (by night) and every fill the other way, keeping the hues, until each pair of the brand's contrast policy
meets `HIGH_CONTRAST_BAR` (7:1 for text, 4.5:1 for indicators, selected states and chart marks). A rebrand or a new
theme gets its set for free; the build fails if the bar cannot be reached. "System" follows the OS's "increase
contrast"; Windows contrast themes (forced colours) always win.

## Text size

The steps are `TEXT_SIZES` in `config/personalize.ts`. They scale the type tokens only, so spacing and layout stay
put and pages reflow around bigger text. Every tab and the settings dialog are checked for reflow at the largest
step (`tests/e2e/shell/personalize.spec.ts`). Add a bigger step only after checking the pages at it.

## Reading font

The brand names it (`personalization.readingFont` in `brand/brand.config.ts`, a Fontsource package or a system font;
OFL or another permissive licence, see [licensing](../licensing.md)). The plugin emits a lazy import of its faces
(`virtual:brand-themes`): nobody downloads it until they choose it.

## Account sync (backend checklist)

`GET /v1/settings/display` answers the record with `updatedAt` (null for an account that never saved one); PATCH
takes any subset and answers the full record. At start the newer side wins: the account's record, unless the
person changed something on this device after it. Validate with `displayPreferencesPatchSchema`
(`src/api/worker/http/display-preferences.ts`); store unknown theme or text-size ids as given (the app falls back to
the defaults for ones it does not offer).

## Remove personalisation

- Off: `personalize.accessibility` (the section, and stored choices are ignored: the app follows the OS as before),
  `personalize.readingFont`, `personalize.sync` (device only). Off-state tests:
  `tests/unit/personalize/personalize-off.test.tsx`.
- For good: delete `src/app/personalize`, its uses in `src/features/settings/SettingsDialog.tsx`,
  `src/features/settings/AppearanceSection.tsx` and `src/app/shell/essentials.tsx`, `src/copy/en/personalize.ts`,
  the contract `src/api/contract/display-preferences.ts` (with its http, mock and probe fragments, then
  `pnpm contract:openapi`), the `personalization` field of the brand, then the switch group. Keep
  `data-reduced-motion`: theme-boot and the controller still resolve it from the OS, and the CSS depends on it.

## Tests to add

- A new choice: `tests/unit/personalize/controller.test.ts` (the attribute), `tools/vite-plugin-brand/theme-boot.test.ts`
  (before the first paint) and `tests/node/personalize-tokens.test.ts` (the tokens).
- A component with its own motion: check it in the gallery with Settings › Accessibility › Reduce motion.

**Done when:** `pnpm verify` is green.
