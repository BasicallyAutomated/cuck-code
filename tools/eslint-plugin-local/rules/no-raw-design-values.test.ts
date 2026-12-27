import { describe, expect, it } from 'vitest';
import { ruleTester } from '../test-utils.ts';
import rule, { rawDesignValue } from './no-raw-design-values.ts';

describe('rawDesignValue', () => {
  it.each([
    ['#fff', 'color'],
    ['#ffff', 'color'],
    ['#a1b2c3', 'color'],
    ['#a1b2c3d4', 'color'],
    ['rgb(0 0 0 / 50%)', 'color'],
    ['oklch(70% 0.1 250)', 'color'],
    ['0 1px 2px rgba(0,0,0,.2)', 'color'],
    ['1px solid #ccc', 'color'],
    ['rebeccapurple', 'color'],
    ['12px', 'length'],
    ['-0.5rem', 'length'],
    ['.75em', 'length'],
    ['100dvh', 'length'],
    ['0 4px 8px', 'length'],
    ['calc(100% - 12px)', 'length'],
    ['(min-width: 600px)', 'length'],
    ['monospace', 'font'],
    ['"Fixture Sans", system-ui, sans-serif', 'font'],
    ['Menlo, emoji', 'font'],
  ] as const)('%s → %s', (text, kind) => {
    expect(rawDesignValue(text, true)).toBe(kind);
  });

  it.each([
    'transparent',
    'currentColor',
    'inherit',
    '100%',
    '0',
    'auto',
    'var(--space-2)',
    'label',
    'collab(1)',
    'h1',
    'emoji',
    'math',
    'primary',
    '0 0 24 24',
  ])('%s is not a design value', (text) => {
    expect(rawDesignValue(text, true)).toBeUndefined();
  });

  it('only matches named colors as whole strings', () => {
    expect(rawDesignValue('red', false)).toBeUndefined();
  });
});

ruleTester().run('no-raw-design-values', rule, {
  valid: [
    "const c = 'var(--color-accent)';",
    "const t = 'transparent';",
    "import red from './red';",
    "const o = { '#fff': 1, '12px': 2 };",
    "type Hex = '#fff' | '12px';",
    'const w = `${width}px`;',
    'const t = `translate(${x}px, ${y}px)`;',
    "const io = new IntersectionObserver(cb, { rootMargin: '0px 0px 800px 0px' });",
    'const a = <a href="#feed" />;',
    "const a = <Link to={'#face'} />;",
    "const el = document.querySelector('#add');",
    // The style attribute is allowed where the option says so (packages/ui/src).
    { code: 'const a = <div style={{ height }} />;', options: [{ allowStyleAttribute: true }] },
  ],
  invalid: [
    { code: "const c = '#ffffff';", errors: [{ messageId: 'color', data: { text: '#ffffff' } }] },
    { code: "const c = 'rgba(0, 0, 0, 0.5)';", errors: [{ messageId: 'color' }] },
    { code: "const c = 'white';", errors: [{ messageId: 'color' }] },
    { code: "const s = { border: '1px solid red' };", errors: [{ messageId: 'length' }] },
    { code: "const g = '12px';", errors: [{ messageId: 'length' }] },
    { code: "const m = matchMedia('(max-width: 600px)');", errors: [{ messageId: 'length' }] },
    { code: 'const t = `calc(${x} + 12px)`;', errors: [{ messageId: 'length' }] },
    { code: 'const t = `#fff`;', errors: [{ messageId: 'color' }] },
    { code: "const f = 'ui-monospace, monospace';", errors: [{ messageId: 'font' }] },
    { code: 'const a = <div style={{ height }} />;', errors: [{ messageId: 'style' }] },
    { code: 'const a = <Stack style={{}} />;', errors: [{ messageId: 'style' }] },
    { code: 'const a = <div title="#bad" />;', errors: [{ messageId: 'color' }] },
  ],
});
