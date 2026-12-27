import { describe, expect, it } from 'vitest';
import { describeFindings, lintWithRules } from '../test-utils.ts';
import { complexSelectors, ruleName } from './feature-module.ts';

const OPTIONS = { layouts: ['compact', 'medium', 'expanded'] };
const FILE = 'src/features/chat/composer/composer.module.css';
const lint = (code: string) => lintWithRules({ [ruleName]: [OPTIONS] }, { code, file: FILE }).then(describeFindings);

const GLOBAL = `${ruleName}: Unexpected :global: the only allowed form is :global([data-layout='compact']) &`;
const LAYOUT = `${ruleName}: Unexpected [data-layout] outside :global(): use :global([data-layout='compact']) &`;
const SUBJECT = `${ruleName}: Unexpected data-layout hook as the styled element: it only qualifies an ancestor, as in :global([data-layout='compact']) &`;
const UNOWNED = (compound: string) =>
  `${ruleName}: Expected "${compound}" to include a class of this module: without one it styles elements this module does not own`;

describe(ruleName, () => {
  it('accepts the data-layout hook as a leading ancestor, in both quote styles, nested or not', async () => {
    const code = `
      .bar { display: flex; :global([data-layout='compact']) & { display: none; } }
      :global([data-layout="expanded"]) .bar { display: grid; }
      .bar { :global( [ data-layout = 'medium' ] ) & { display: block; } }
    `;
    expect(await lint(code)).toEqual([]);
  });

  it('rejects every other :global', async () => {
    expect(
      await lint(`
        :global(.dark) .a { display: none; }
        :global .b { display: none; }
        :global([data-layout='huge']) .c { display: none; }
        :global([data-theme='dark']) .d { display: none; }
      `),
    ).toEqual([GLOBAL, GLOBAL, GLOBAL, GLOBAL]);
  });

  it('rejects [data-layout] outside :global()', async () => {
    expect(await lint(".a[data-layout='compact'] { display: none; }")).toEqual([LAYOUT]);
  });

  it('rejects the data-layout hook as the styled element (it would style <html>)', async () => {
    expect(
      await lint(
        ":global([data-layout='compact']) { overflow: hidden; } .a :global([data-layout='medium']) { gap: 0; }",
      ),
    ).toEqual([SUBJECT, SUBJECT]);
  });

  it('accepts selectors whose every compound names a class of this module (or & for one)', async () => {
    const code = `
      .a, .b:hover, .c::before, .d.e:not(.f), .g > .h + .i ~ .j, .k:has(> .l) { display: grid; }
      .m { &:focus-visible { outline-style: solid; } & > .n { display: none; } .o & { display: none; } }
      .p { > .q { display: none; } }
      @keyframes pulse { from { opacity: 0; } 50% { opacity: 1; } }
    `;
    expect(await lint(code)).toEqual([]);
  });

  it('rejects compounds without a module class: pseudo-only (implicit *) and :root/::selection', async () => {
    expect(
      await lint(`
        :root { overflow: hidden; }
        :focus-visible, ::selection { outline-style: none; }
        .list > :nth-child(odd) { display: none; }
        .panel :disabled, .panel :not(.x) { visibility: hidden; }
        .p { :hover { display: none; } > :first-child { display: none; } }
        :is(.a, .b) { display: none; }
      `),
    ).toEqual([
      UNOWNED(':root'),
      UNOWNED(':focus-visible'),
      UNOWNED('::selection'),
      UNOWNED(':nth-child(odd)'),
      UNOWNED(':disabled'),
      UNOWNED(':not(.x)'),
      UNOWNED(':hover'),
      UNOWNED(':first-child'),
      UNOWNED(':is(.a, .b)'),
    ]);
  });

  it('reports the offending compound in a middle position too', async () => {
    expect(await lint('.a :hover .b { display: none; }')).toEqual([UNOWNED(':hover')]);
  });
});

describe('complexSelectors', () => {
  const shape = (selector: string) =>
    complexSelectors(selector).map((compounds) => compounds.map(({ text, local }) => `${text}${local ? '' : '!'}`));

  it('splits lists and combinators, keeping arguments, attributes, strings and escapes intact', () => {
    expect(shape('.a > .b:not(.c, .d) + [x="a, b"], .e\\:f ~ :hover, & .g')).toEqual([
      ['.a', '.b:not(.c, .d)', '[x="a, b"]!'],
      ['.e\\:f', ':hover!'],
      ['&', '.g'],
    ]);
  });

  it('ignores comments between compounds and treats :local(...) as a module class', () => {
    expect(shape('.a /* x, y */ > :local(.b)')).toEqual([['.a', ':local(.b)']]);
  });
});
