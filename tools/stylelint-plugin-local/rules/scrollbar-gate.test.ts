import { describe, expect, it } from 'vitest';
import { describeFindings, lintWithRules } from '../test-utils.ts';
import { ruleName } from './scrollbar-gate.ts';

const THEME_FILE = 'packages/ui/src/styles/scrollbars.css';
const lint = (code: string, file = THEME_FILE) =>
  lintWithRules({ [ruleName]: [{ file: THEME_FILE }] }, { code, file }).then(describeFindings);

const VALID_THEME = `
  @layer base {
    @supports (scrollbar-color: auto) {
      :root { scrollbar-color: var(--color-scrollbar-thumb) var(--color-scrollbar-track); }
      *, *::before, *::after { scrollbar-width: thin; }
    }

    @supports not (scrollbar-color: auto) {
      *::-webkit-scrollbar { inline-size: var(--scrollbar-size); }
      *::-webkit-scrollbar-thumb { background-color: var(--color-scrollbar-thumb); }
      *::-webkit-scrollbar-thumb:hover { background-color: var(--color-scrollbar-thumb-hover); }
    }
  }
`;

describe(ruleName, () => {
  it('accepts the gated global theme in the scrollbars file', async () => {
    expect(await lint(VALID_THEME)).toEqual([]);
  });

  it('tolerates whitespace and case differences in the @supports condition', async () => {
    expect(await lint('@SUPPORTS ( scrollbar-color:auto ) { :root { scrollbar-width: thin; } }')).toEqual([]);
  });

  it('rejects scrollbar properties and selectors in any other file', async () => {
    expect(await lint(VALID_THEME, 'packages/ui/src/ScrollArea/scroll-area.module.css')).toEqual([
      `${ruleName}: Unexpected "scrollbar-color" outside ${THEME_FILE}: scrollbars are themed globally`,
      `${ruleName}: Unexpected "scrollbar-width" outside ${THEME_FILE}: scrollbars are themed globally`,
      `${ruleName}: Unexpected ::-webkit-scrollbar selector outside ${THEME_FILE}`,
      `${ruleName}: Unexpected ::-webkit-scrollbar selector outside ${THEME_FILE}`,
      `${ruleName}: Unexpected ::-webkit-scrollbar selector outside ${THEME_FILE}`,
    ]);
  });

  it('rejects ungated or wrongly gated scrollbar properties in the theme file', async () => {
    expect(
      await lint(`
        :root { scrollbar-color: var(--a) var(--b); }
        @supports not (scrollbar-color: auto) { :root { scrollbar-width: thin; } }
        @supports (scrollbar-width: thin) { :root { scrollbar-width: thin; } }
      `),
    ).toEqual([
      `${ruleName}: Expected "scrollbar-color" inside @supports (scrollbar-color: auto)`,
      `${ruleName}: Expected "scrollbar-width" inside @supports (scrollbar-color: auto)`,
      `${ruleName}: Expected "scrollbar-width" inside @supports (scrollbar-color: auto)`,
    ]);
  });

  it('rejects legacy pseudo-elements outside @supports not (scrollbar-color: auto)', async () => {
    expect(
      await lint(`
        *::-webkit-scrollbar { display: none; }
        @supports (scrollbar-color: auto) { .x::-webkit-scrollbar-thumb { display: none; } }
      `),
    ).toEqual([
      `${ruleName}: Expected ::-webkit-scrollbar selectors inside @supports not (scrollbar-color: auto)`,
      `${ruleName}: Expected ::-webkit-scrollbar selectors inside @supports not (scrollbar-color: auto)`,
    ]);
  });

  it('allows scrollbar-gutter anywhere (layout, not theming)', async () => {
    expect(await lint('.timeline { scrollbar-gutter: stable; }', 'src/features/chat/timeline.module.css')).toEqual([]);
  });

  it('treats anonymous input as "not the theme file"', async () => {
    const outcome = await lintWithRules({ [ruleName]: [{ file: THEME_FILE }] }, { code: VALID_THEME });
    expect(outcome.findings).toHaveLength(5);
  });

  it('rejects a malformed option', async () => {
    const outcome = await lintWithRules({ [ruleName]: [true] }, { code: VALID_THEME, file: THEME_FILE });
    expect(outcome.invalidOptions).toEqual([`Invalid option "true" for rule "${ruleName}"`]);
  });
});
