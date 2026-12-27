import { describe, expect, it } from 'vitest';
import {
  removeSheetInFormula,
  renameSheetInFormula,
  rewriteForStructure,
  shiftFormula,
  type StructureOp,
} from './rewrite.ts';

describe('shiftFormula (fill, paste)', () => {
  it.each([
    ['=A1+B2', 1, 0, '=A2+B3'],
    ['=A1+B2', 0, 2, '=C1+D2'],
    ['=$A$1+A1', 3, 3, '=$A$1+D4'],
    ['=$A1+A$1', 2, 2, '=$A3+C$1'],
    ['=SUM(A1:A3)', 1, 1, '=SUM(B2:B4)'],
    ['=SUM($A$1:A3)', 2, 0, '=SUM($A$1:A5)'],
    ['=Sheet2!B2*2', 1, 0, '=Sheet2!B3*2'],
    ["='My sheet'!A1", 0, 1, "='My sheet'!B1"],
    ['=A2', -1, 0, '=A1'],
    ['=A1', -1, 0, '=#REF!'],
    ['=SUM(A1:B2)', 0, -1, '=SUM(#REF!)'],
    ['=$A$1', -5, -5, '=$A$1'],
    ['="A1"&A1', 1, 0, '="A1"&A2'],
  ])('%s moved (%i, %i) is %s', (input, dRow, dCol, expected) => {
    expect(shiftFormula(input, dRow, dCol)).toBe(expected);
  });

  it('leaves literals and unreadable formulas alone', () => {
    expect(shiftFormula('A1', 1, 1)).toBe('A1');
    expect(shiftFormula('42', 1, 1)).toBe('42');
    expect(shiftFormula('=SUM(', 1, 1)).toBe('=SUM(');
    expect(shiftFormula('=a1 + b1', 0, 0)).toBe('=a1 + b1');
  });

  it('canonicalises the text it rewrites', () => {
    expect(shiftFormula('=sum( a1 )', 1, 0)).toBe('=SUM(A2)');
  });
});

describe('rewriteForStructure', () => {
  const op = (overrides: Partial<StructureOp>): StructureOp => ({
    kind: 'insert',
    axis: 'row',
    sheetName: 'Sheet1',
    at: 2,
    count: 1,
    formulaSheetName: 'Sheet1',
    ...overrides,
  });

  it('moves references at or after an inserted row, absolute ones too', () => {
    expect(rewriteForStructure('=A2+A3+$A$3+A4', op({}))).toBe('=A2+A4+$A$4+A5');
  });

  it('grows a range that spans the insertion', () => {
    expect(rewriteForStructure('=SUM(A1:A5)', op({}))).toBe('=SUM(A1:A6)');
    expect(rewriteForStructure('=SUM(A5:A1)', op({}))).toBe('=SUM(A6:A1)');
    expect(rewriteForStructure('=SUM(A3:A5)', op({}))).toBe('=SUM(A4:A6)');
    expect(rewriteForStructure('=SUM(A1:A2)', op({}))).toBe('=SUM(A1:A2)');
  });

  it('deletes: #REF! inside, shrinks across, shifts after', () => {
    const del = op({ kind: 'delete', at: 2, count: 2 });
    expect(rewriteForStructure('=A3', del)).toBe('=#REF!');
    expect(rewriteForStructure('=A4', del)).toBe('=#REF!');
    expect(rewriteForStructure('=A5+A2', del)).toBe('=A3+A2');
    expect(rewriteForStructure('=SUM(A1:A6)', del)).toBe('=SUM(A1:A4)');
    expect(rewriteForStructure('=SUM(A3:A6)', del)).toBe('=SUM(A3:A4)');
    expect(rewriteForStructure('=SUM(A1:A3)', del)).toBe('=SUM(A1:A2)');
    expect(rewriteForStructure('=SUM(A3:A4)', del)).toBe('=SUM(#REF!)');
  });

  it('works on columns', () => {
    const insert = op({ axis: 'col', at: 1, count: 2 });
    expect(rewriteForStructure('=A1+B1+C1', insert)).toBe('=A1+D1+E1');
    expect(rewriteForStructure('=SUM(A1:C1)', insert)).toBe('=SUM(A1:E1)');
    const del = op({ axis: 'col', kind: 'delete', at: 0, count: 1 });
    expect(rewriteForStructure('=A1+B1', del)).toBe('=#REF!+A1');
  });

  it('only touches references to the changed sheet', () => {
    const other = op({ formulaSheetName: 'Sheet2' });
    expect(rewriteForStructure('=A5+Sheet1!A5+sheet1!A5', other)).toBe('=A5+Sheet1!A6+sheet1!A6');
    expect(rewriteForStructure('=Sheet2!A5', op({}))).toBe('=Sheet2!A5');
  });

  it('leaves literals alone', () => {
    expect(rewriteForStructure('A5', op({}))).toBe('A5');
  });
});

describe('renaming and removing sheets', () => {
  it('renames references (any case), quoting as needed', () => {
    expect(renameSheetInFormula('=Sheet2!A1+sheet2!B1+A1', 'Sheet2', 'Q3 data')).toBe("='Q3 data'!A1+'Q3 data'!B1+A1");
    expect(renameSheetInFormula('=Other!A1', 'Sheet2', 'X')).toBe('=Other!A1');
  });

  it('turns references to a removed sheet into #REF!', () => {
    expect(removeSheetInFormula('=SUM(Sheet2!A1:A3)+A1', 'sheet2')).toBe('=SUM(#REF!)+A1');
  });
});
