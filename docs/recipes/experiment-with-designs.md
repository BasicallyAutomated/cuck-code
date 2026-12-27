# Experiment with designs

Try a new look (colours, fonts, sizes, corners, shadows, motion) without touching code or tests, then keep it as a
saved variant and make it the brand when you are sure. The full guide, with what the contrast check refuses, is
[rebranding › Experimenting with designs](../rebranding.md#experimenting-with-designs).

1. Run `pnpm dev` and open `/__gallery?tune` (the LAN preview on port 4181 works too). Tune with the panel. Its
   **Contrast check** runs the pairs `pnpm brand:check` enforces; fix every pair it lists before you keep a look.
2. Press **Download as variant** (name it first) and move the file into `brand/variants/`. **Copy as config**
   copies only the changed fields instead, to paste into `brand/brand.config.ts` by hand.
3. Run `pnpm brand:variants` to see every saved variant with its contrast summary.
4. Run `pnpm brand:use <name>` to preview a variant in the dev server (it restarts itself; reload the page), and
   `pnpm brand:use --reset` to go back. Only the dev server previews it: builds and tests keep the main brand.
5. To make it the brand: `pnpm brand:promote <name>` (`--dry-run` first to see the changes). It edits
   `brand/brand.config.ts` in place and runs `pnpm brand:sync`.
6. Commit the variant file, or the promoted brand with everything `pnpm brand:sync` changed.

## Tests to add

None for a variant: `pnpm brand:check` validates every file in `brand/variants/` (schema, every contrast pair,
fonts, art). After a promotion the gallery's visual baselines change on purpose: look at the new screenshots,
then regenerate them as [add-a-component](add-a-component.md) shows.

**Done when:** `pnpm verify` is green.
