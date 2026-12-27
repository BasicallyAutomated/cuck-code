import { describe, expect, it } from 'vitest';
import {
  formatFormula,
  isFormulaInput,
  mapReferences,
  parseFormula,
  quoteSheetName,
  walkFormula,
  type FormulaAst,
} from './parse.ts';

function ast(source: string): FormulaAst {
  const result = parseFormula(source);
  if (!result.ok) throw new Error(`did not parse: ${result.message}`);
  return result.ast;
}

const roundTrip = (source: string): string => formatFormula(ast(source));

describe('isFormulaInput', () => {
  it('needs = and something after it', () => {
    expect(isFormulaInput('=A1')).toBe(true);
    expect(isFormulaInput('=')).toBe(false);
    expect(isFormulaInput('A1')).toBe(false);
    expect(isFormulaInput(' =A1')).toBe(false);
  });
});

describe('parseFormula: literals', () => {
  it('reads numbers', () => {
    expect(ast('42')).toEqual({ type: 'number', value: 42 });
    expect(ast('2.5')).toEqual({ type: 'number', value: 2.5 });
    expect(ast('.5')).toEqual({ type: 'number', value: 0.5 });
    expect(ast('1e3')).toEqual({ type: 'number', value: 1000 });
    expect(ast('1.5E-2')).toEqual({ type: 'number', value: 0.015 });
  });

  it('reads text with doubled quotes', () => {
    expect(ast('"say ""hi"""')).toEqual({ type: 'string', value: 'say "hi"' });
    expect(ast('""')).toEqual({ type: 'string', value: '' });
  });

  it('reads booleans in any case and error literals', () => {
    expect(ast('true')).toEqual({ type: 'boolean', value: true });
    expect(ast('FALSE')).toEqual({ type: 'boolean', value: false });
    expect(ast('#REF!')).toEqual({ type: 'error', code: '#REF!' });
    expect(ast('#n/a')).toEqual({ type: 'error', code: '#N/A' });
    expect(ast('#DIV/0!')).toEqual({ type: 'error', code: '#DIV/0!' });
  });
});

describe('parseFormula: references', () => {
  it('reads cells with $ marks', () => {
    expect(ast('B3')).toEqual({ type: 'ref', sheet: null, point: { row: 2, col: 1, rowAbs: false, colAbs: false } });
    expect(ast('$B3')).toMatchObject({ point: { colAbs: true, rowAbs: false } });
    expect(ast('B$3')).toMatchObject({ point: { colAbs: false, rowAbs: true } });
    expect(ast('$b$3')).toMatchObject({ point: { row: 2, col: 1, colAbs: true, rowAbs: true } });
  });

  it('reads ranges', () => {
    expect(ast('A1:B3')).toEqual({
      type: 'range',
      sheet: null,
      start: { row: 0, col: 0, rowAbs: false, colAbs: false },
      end: { row: 2, col: 1, rowAbs: false, colAbs: false },
    });
  });

  it('reads references on other sheets, quoted or not', () => {
    expect(ast('Sheet2!A1')).toMatchObject({ type: 'ref', sheet: 'Sheet2' });
    expect(ast("'My sheet'!A1:B2")).toMatchObject({ type: 'range', sheet: 'My sheet' });
    expect(ast("'Bob''s'!C3")).toMatchObject({ type: 'ref', sheet: "Bob's" });
    expect(ast('Data.2026!A1')).toMatchObject({ type: 'ref', sheet: 'Data.2026' });
    expect(ast('Sheet2!#REF!')).toEqual({ type: 'error', code: '#REF!' });
  });

  it('reads a bare word as a name, and a word with ( as a call', () => {
    expect(ast('foo')).toEqual({ type: 'name', name: 'foo' });
    expect(ast('LOG10(100)')).toMatchObject({ type: 'call', name: 'LOG10' });
    expect(ast('log10')).toMatchObject({ type: 'ref' });
  });
});

describe('parseFormula: calls', () => {
  it('upper-cases names, allows dots, empty and missing arguments, and ; between arguments', () => {
    expect(ast('sum(1,2)')).toEqual({
      type: 'call',
      name: 'SUM',
      args: [
        { type: 'number', value: 1 },
        { type: 'number', value: 2 },
      ],
    });
    expect(ast('PI()')).toEqual({ type: 'call', name: 'PI', args: [] });
    expect(ast('T.TEST(A1:A3,B1:B3,2,1)')).toMatchObject({ type: 'call', name: 'T.TEST' });
    expect(ast('IF(A1,,2)')).toMatchObject({
      args: [{ type: 'ref' }, { type: 'missing' }, { type: 'number', value: 2 }],
    });
    expect(ast('IF(A1,1,)')).toMatchObject({ args: [{ type: 'ref' }, { type: 'number' }, { type: 'missing' }] });
    expect(ast('SUM(1;2)')).toMatchObject({ args: [{ value: 1 }, { value: 2 }] });
  });

  it('nests', () => {
    expect(roundTrip('IF(AND(A1>0,B1<5),SUM(C1:C9),"no")')).toBe('IF(AND(A1>0,B1<5),SUM(C1:C9),"no")');
  });
});

describe('parseFormula: precedence', () => {
  const shape = (node: FormulaAst): unknown => {
    switch (node.type) {
      case 'binary':
        return [node.op, shape(node.left), shape(node.right)];
      case 'unary':
        return [`u${node.op}`, shape(node.operand)];
      case 'percent':
        return ['%', shape(node.operand)];
      case 'group':
        return shape(node.inner);
      case 'number':
        return node.value;
      default:
        return formatFormula(node);
    }
  };

  it.each([
    ['1+2*3', ['+', 1, ['*', 2, 3]]],
    ['(1+2)*3', ['*', ['+', 1, 2], 3]],
    ['2^3^2', ['^', ['^', 2, 3], 2]],
    ['-2^2', ['^', ['u-', 2], 2]],
    ['1-2-3', ['-', ['-', 1, 2], 3]],
    ['8/4/2', ['/', ['/', 8, 4], 2]],
    ['50%*2', ['*', ['%', 50], 2]],
    ['1+2&3', ['&', ['+', 1, 2], 3]],
    ['1&2=12', ['=', ['&', 1, 2], 12]],
    ['A1<>B1', ['<>', 'A1', 'B1']],
    ['1<=2', ['<=', 1, 2]],
    ['--1', ['u-', ['u-', 1]]],
    ['2*-3', ['*', 2, ['u-', 3]]],
    ['A1:B2', 'A1:B2'],
  ])('%s', (source, expected) => {
    expect(shape(ast(source))).toEqual(expected);
  });

  it('ignores spaces between tokens', () => {
    expect(roundTrip(' SUM( A1 : B2 , 3 ) + 1 ')).toBe('SUM(A1:B2,3)+1');
  });
});

describe('parseFormula: errors', () => {
  it.each([
    '1+',
    '(1',
    'SUM(1',
    '"open',
    "'Sheet!A1",
    '1 2',
    ')',
    '*3',
    'Sheet2!',
    'Sheet2!foo',
    '#WHAT',
    '@',
    'A1:',
    'A1:foo',
    '2B',
  ])('%j is a syntax error', (source) => {
    const result = parseFormula(source);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).not.toBe('');
  });

  it('rejects an empty formula', () => {
    expect(parseFormula('').ok).toBe(false);
  });
});

describe('formatFormula', () => {
  it.each([
    'SUM(A1:B2)*2',
    '$A$1+B$2+$C3',
    "'My sheet'!A1+Sheet2!B2",
    "'Bob''s'!A1",
    '"a ""b"""&C1',
    '-A1%',
    '(1+2)*3',
    'IF(A1,,2)',
    '#REF!+1',
    'TRUE',
    '1E+21',
    "'A1'!B2",
    "'TRUE'!B2",
  ])('round-trips %s', (source) => {
    expect(roundTrip(source)).toBe(source);
  });

  it('canonicalises case', () => {
    expect(roundTrip('sum(a1:b2)')).toBe('SUM(A1:B2)');
    expect(roundTrip('true')).toBe('TRUE');
  });

  it('quotes sheet names that need it', () => {
    expect(quoteSheetName('Sheet1')).toBe('Sheet1');
    expect(quoteSheetName('My sheet')).toBe("'My sheet'");
    expect(quoteSheetName('A1')).toBe("'A1'");
    expect(quoteSheetName('2026')).toBe("'2026'");
    expect(quoteSheetName("it's")).toBe("'it''s'");
  });
});

describe('walking and mapping', () => {
  it('visits every node, parents first', () => {
    const types = [...walkFormula(ast('SUM(A1,B1*2)'))].map((node) => node.type);
    expect(types).toEqual(['call', 'ref', 'binary', 'ref', 'number']);
  });

  it('maps references and keeps the rest', () => {
    const mapped = mapReferences(ast('SUM(A1:A3)+B1'), (node) =>
      node.type === 'ref' ? { type: 'number', value: 7 } : node,
    );
    expect(formatFormula(mapped)).toBe('SUM(A1:A3)+7');
  });
});
