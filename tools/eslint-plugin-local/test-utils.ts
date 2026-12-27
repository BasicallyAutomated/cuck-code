/**
 * RuleTester wiring for Vitest (node project). ESLint's RuleTester calls `describe`/`it` hooks, which
 * Vitest does not expose as globals here, so they are handed over explicitly.
 *
 * `typedRuleTester()` parses with a real TS program (projectService + ./fixtures/tsconfig.json) for the
 * rules' type-aware narrowing; every case is linted as ./fixtures/component.tsx with its own content.
 */
import path from 'node:path';
import { RuleTester } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, it } from 'vitest';

RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const FIXTURES = path.join(import.meta.dirname, 'fixtures');

/** The typed fixture project's root file; cases override its content in memory. */
export const fixtureFile = (): string => path.join(FIXTURES, 'component.tsx');

export function ruleTester(): RuleTester {
  return new RuleTester({
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
  });
}

export function typedRuleTester(): RuleTester {
  return new RuleTester({
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: {
        ecmaFeatures: { jsx: true },
        projectService: true,
        tsconfigRootDir: FIXTURES,
      },
    },
  });
}

/** Builds a string containing `code point` without writing the raw character into this source file. */
export const char = (codePoint: number): string => String.fromCodePoint(codePoint);
