# Naming styles and slash commands

The app has two ways to say everything: the joke (`cuck`) and the plain wording (`standard`). A person picks theirs,
and the brand pack sets the default for everyone who has not. Both always exist for every command and every word, and
a slash command typed in either style always works.

## Who decides

One pure function, `resolveNamingStyle` (`packages/ui/src/commands/style.ts`), called by the app and the CLI. Cuck
Code is a local app, so there is no organization lock and no hub default. In order: the person's own setting, the
brand pack's default (`personalization.namingStyle` in `brand/brand.config.ts`), `cuck`. Then the language: Spanish
and Portuguese ship `standard` only (`styles` in `config/locales.ts`), so they show `standard` whatever was chosen.

- **The app:** Settings › Appearance › Naming style (`src/app/personalize/NamingStyleSetting.tsx`). The pick is the
  `namingStyle` field of the personalisation record (`config/personalize.ts`: `default` follows the brand, else
  `cuck` or `standard`), stored on the device and synced with the display preferences (`PATCH /v1/settings/display`).
  Components read a styled text with `useStyledCopy()` (`src/app/personalize/naming-style.ts`):
  `ts('code.agent.placeholder')` is "Ask the Bull to change something" or "Ask the agent to change something".
- **The CLI:** its setting is `namingStyle` (`config set namingStyle standard`).

## The words

`brand/vocabulary.ts` is the one data file of the product's own words (the Bull, the Boys, Aftercare…). Each term is
`{ cuck, standard }`. `src/copy/en/vocab.ts` publishes it as the `vocab` module, and a sentence reads a term through
the style layer (`useStyledCopy`) instead of writing the word. The owner edits the list there; an edit is a strings-only change.

A styled text in a catalog is a node with exactly two children, `cuck` and `standard`. The parity test
(`tests/unit/copy/naming-styles.test.ts`) fails the build when a node lacks either, or when their `{parameters}` differ.

## The commands

`packages/ui/src/commands/definitions.ts` is THE command registry: a stable id (`model.select`), one alias per style
(`/bulls` and `/model`), the surfaces that offer it and its arguments. The composer, LLM Chat and the CLI import the
same registry (`@cuckcode/ui/commands`) and bind what a command does on their own surface with `bind`.

To add a command:

1. Add a `define(...)` line to `COMMAND_DEFINITIONS` with both aliases. A shared alias, in either style, fails
   `createCommandRegistry`.
2. Add its `title` and `description` (each a `{ cuck, standard }` node) to `src/copy/en/commands.ts`, under the id's
   path (`model.select` is `commands.model.select`), and the Spanish and Portuguese `standard` texts in
   `src/copy/es/commands.ts` and `src/copy/pt/commands.ts`.
3. Bind a handler where the command runs (the CLI's is `runSlash`, in `packages/cli/src/tui/commands.ts`, which also
   needs a `slash.descriptions` line in `src/copy/en/cli.ts`).

## The brand rule

`pnpm brand:check` also runs `scripts/brand-affiliation.ts`: nothing in `brand/` or `src/copy/` may say or suggest that
the app is made, endorsed or certified by Anthropic, or is Claude Code (no logo, no mascot art, no "official",
"powered by" or "from Anthropic"). "Runs Claude Code" and "uses Claude models" stay allowed: they name what it runs.

## Tests to add

- `packages/ui/src/commands/definitions.test.ts`: every command reachable by both aliases, no duplicate alias.
- `tests/unit/copy/naming-styles.test.ts`: both values for every styled text, the style resolver with its mutants.
- `tests/unit/personalize/naming-style.test.tsx`: the brand default, the stored pick, the setting and a styled text
  changing with it.
- `scripts/brand-affiliation.test.ts`: a planted claim is caught and "runs Claude Code" is not.

**Done when:** `pnpm check:locales`, `pnpm brand:check` and `pnpm check:docs` are green, and the tests above pass.
