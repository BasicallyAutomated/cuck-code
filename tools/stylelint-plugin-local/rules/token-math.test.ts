import { describe, expect, it } from 'vitest';
import { describeFindings, lintWithRules } from '../test-utils.ts';
import { ruleName } from './token-math.ts';

const lint = (code: string) => lintWithRules({ [ruleName]: true }, { code });
const findings = async (code: string) => describeFindings(await lint(code));

const RAW_LEAF = (leaf: string, fn: string) =>
  `${ruleName}: Unexpected raw value "${leaf}" in ${fn}(): use var(--token), env(safe-area-inset-*), a unitless number or a percentage`;
const PRIVATE = (leaf: string, prop: string, target: string) =>
  `${ruleName}: Unexpected "${leaf}" in "${prop}" (used by ${target}): use a token`;
const FALLBACK = (leaf: string, target: string) =>
  `${ruleName}: Unexpected "${leaf}" in a var() fallback for ${target}: use a token`;
const TOKEN_FALLBACK = (name: string) =>
  `${ruleName}: Unexpected fallback in var(${name}): generated tokens always exist, so a fallback is dead code or a way around the tokens`;

describe(ruleName, () => {
  describe('math', () => {
    it.each([
      'padding-inline: calc(var(--a) * 2)',
      'inset-inline-start: calc(100% - var(--layout-sidebar-width))',
      'margin-block: calc(100dvh - var(--layout-header-height))',
      'padding-block-end: max(var(--space-2), env(safe-area-inset-bottom))',
      'padding-block-start: env(safe-area-inset-top, 0)',
      'gap: clamp(var(--a), 50%, var(--b))',
      'outline-offset: calc((var(--a) + var(--b)) * -1)',
      'margin-inline: min(var(--a), calc(var(--b) / 2))',
      'padding-inline: CALC(var(--a) * 2)',
      'z-index: calc(var(--z-popover) + 1)',
    ])('accepts %s', async (declaration) => {
      expect(await findings(`.a { ${declaration}; }`)).toEqual([]);
    });

    it('reports raw lengths inside math in strict properties, with their position', async () => {
      const outcome = await lint('.a {\n  padding-inline: calc(var(--a) + 1rem);\n}');
      expect(describeFindings(outcome)).toEqual([RAW_LEAF('1rem', 'calc')]);
      expect(outcome.findings[0]).toMatchObject({ line: 2, column: 35 });
    });

    it('reports math that references no token (a laundered literal)', async () => {
      expect(await findings('.a { opacity: calc(0.5); z-index: max(1, 2); }')).toEqual([
        `${ruleName}: Expected calc() to reference at least one token`,
        `${ruleName}: Expected max() to reference at least one token`,
      ]);
    });

    it('allows only 100 of a viewport unit (the whole viewport), not arbitrary fractions', async () => {
      expect(await findings('.a { margin-inline: calc(50vw - var(--a)); }')).toEqual([RAW_LEAF('50vw', 'calc')]);
    });

    it('reports non-math functions and foreign env() variables inside math', async () => {
      expect(
        await findings(
          '.a { padding: calc(var(--a) * round(1.5)); inset-inline-start: calc(env(titlebar-area-x) + var(--a)); }',
        ),
      ).toEqual([
        `${ruleName}: Unexpected round() inside calc()`,
        `${ruleName}: Unexpected env(titlebar-area-x): only env(safe-area-inset-*) is allowed`,
      ]);
    });

    it('reports raw lengths nested deeper inside math', async () => {
      expect(await findings('.a { margin-block: 0 calc(var(--a) + min(var(--b), 0.5em)); }')).toEqual([
        RAW_LEAF('0.5em', 'calc'),
      ]);
    });

    it('leaves math in non-strict properties (sizing, transforms) alone, like their bare values', async () => {
      const code = `.a {
        max-inline-size: min(65ch, 100%);
        inline-size: calc(var(--a) + 20rem);
        transform: translateY(calc(var(--a) + 2rem));
        grid-template-columns: minmax(0, calc(var(--a) * 3)) 1fr;
      }`;
      expect(await findings(code)).toEqual([]);
    });
  });

  describe('var() fallbacks', () => {
    it('rejects any fallback on a generated token (known-token guarantees it exists)', async () => {
      expect(
        await findings('.a { z-index: var(--z-popover, 9999); inline-size: var(--layout-sidebar-width, 20rem); }'),
      ).toEqual([TOKEN_FALLBACK('--z-popover'), TOKEN_FALLBACK('--layout-sidebar-width')]);
    });

    it('rejects a fallback on a generated token even when it is another token, and inside math', async () => {
      expect(await findings('.a { gap: var(--space-1, var(--space-2)); padding: calc(var(--a, 1) * 2); }')).toEqual([
        TOKEN_FALLBACK('--space-1'),
        TOKEN_FALLBACK('--a'),
      ]);
    });

    it('checks fallbacks on Base UI and private variables as a value of the consuming property', async () => {
      const code = `.a {
        --_z: var(--z-sticky);
        inset-inline-start: var(--active-tab-left, 0);
        inline-size: var(--anchor-width, 20rem);
        z-index: var(--_z, 9999);
        opacity: var(--_z, 1);
        font-family: var(--_z, 'Comic Sans MS');
        transition: opacity var(--duration-fast) var(--_z, cubic-bezier(0.9, 0, 0.1, 1));
      }`;
      expect(await findings(code)).toEqual([
        FALLBACK('9999', '"z-index"'),
        FALLBACK('Comic Sans MS', '"font-family"'),
        FALLBACK('cubic-bezier()', '"transition"'),
      ]);
    });
  });

  describe('component-private properties', () => {
    it.each([
      ['--_pad: var(--space-2); padding: var(--_pad)'],
      ['--_ring: inset 0 0 0 var(--focus-ring-width) var(--focus-ring-color); box-shadow: var(--_ring)'],
      ['--_o: 1; opacity: var(--_o)'],
      ['--_b: thin solid var(--color-border); border: var(--_b)'],
      ['--_x: 50%; inset-inline-start: var(--_x)'],
      ['--_m: auto; margin-inline: var(--_m)'],
      ['--_t: background-color var(--duration-fast) var(--easing-standard); transition: var(--_t)'],
      ['--_spin: spin var(--duration-slow) linear infinite; animation: var(--_spin)'],
      ['--_gap: calc(var(--space-1) * 3); gap: var(--_gap)'],
      ['--_zero-time: 0ms; transition-delay: var(--_zero-time)'],
    ])('accepts what the consuming strict property accepts: %s', async (declarations) => {
      expect(await findings(`.a { ${declarations}; }`)).toEqual([]);
    });

    it('is unrestricted when only non-strict properties consume it, like those properties', async () => {
      const code = `.a {
        --_ratio: 1.5; --_share: 50%; --_w: 20rem; --_direction: row;
        --_lift: translateY(calc(var(--space-1) * -1));
        aspect-ratio: var(--_ratio); flex-basis: var(--_share); inline-size: var(--_w);
        flex-direction: var(--_direction); transform: var(--_lift);
      }`;
      expect(await findings(code)).toEqual([]);
    });

    it('rejects what the consuming strict property would reject written in place', async () => {
      const code = `.a {
        --_z: 9999; --_o: 0.5; --_lh: 1.7; --_r: 37%; --_e: ease-in; --_f: 'Comic Sans MS', cursive;
        --_fw: bold; --_c: cubic-bezier(0.1, 0.7, 1, 0.1);
        z-index: var(--_z); opacity: var(--_o); line-height: var(--_lh); border-radius: var(--_r);
        transition-timing-function: var(--_e); font-family: var(--_f); font-weight: var(--_fw);
        animation-timing-function: var(--_c);
      }`;
      expect(await findings(code)).toEqual([
        PRIVATE('9999', '--_z', '"z-index"'),
        PRIVATE('0.5', '--_o', '"opacity"'),
        PRIVATE('1.7', '--_lh', '"line-height"'),
        PRIVATE('37%', '--_r', '"border-radius"'),
        PRIVATE('ease-in', '--_e', '"transition-timing-function"'),
        PRIVATE('Comic Sans MS', '--_f', '"font-family"'),
        PRIVATE('cursive', '--_f', '"font-family"'),
        PRIVATE('bold', '--_fw', '"font-weight"'),
        PRIVATE('cubic-bezier()', '--_c', '"animation-timing-function"'),
      ]);
    });

    it('must satisfy every strict consumer, wherever in the file they are', async () => {
      const code = '.a { --_v: 1; } .b { opacity: var(--_v); } .c { z-index: var(--_v); inline-size: var(--_v); }';
      expect(await findings(code)).toEqual([PRIVATE('1', '--_v', '"opacity", "z-index"')]);
    });

    it('follows chains of private properties (and survives cycles)', async () => {
      const code = `.a {
        --_a: 3; --_b: var(--_a); z-index: var(--_b);
        --_x: var(--_y); --_y: var(--_x); opacity: var(--_x);
      }`;
      expect(await findings(code)).toEqual([PRIVATE('3', '--_a', '"z-index"')]);
    });

    it('holds a private property no declaration in this file consumes to the neutral values', async () => {
      expect(await findings('.a { --_gap: 1rem; --_ok: var(--space-2); --_none: none; --_n: 2; }')).toEqual([
        PRIVATE('1rem', '--_gap', 'no declaration in this file'),
        PRIVATE('2', '--_n', 'no declaration in this file'),
      ]);
    });
  });
});
