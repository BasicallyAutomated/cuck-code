import { describe, expect, it } from 'vitest';
import { describeFormula } from './explain.ts';

describe('describeFormula', () => {
  it('explains a ratio of two aggregates', () => {
    const explanation = describeFormula('=SUM(B2:B9)/COUNT(B2:B9)');
    expect(explanation.ok).toBe(true);
    expect(explanation.summary).toBe('Divides SUM(B2:B9) by COUNT(B2:B9).');
    expect(explanation.steps).toEqual([
      'SUM adds the numbers (the cells B2:B9).',
      'COUNT counts the cells that hold numbers (the cells B2:B9).',
    ]);
  });

  it('explains a call at the top', () => {
    const explanation = describeFormula('=IF(A1>10,"big","small")');
    expect(explanation.summary).toBe(
      'Uses IF, which picks one of two values by a condition (A1>10, the text "big", the text "small").',
    );
    expect(explanation.steps).toEqual([
      'IF picks one of two values by a condition (A1>10, the text "big", the text "small").',
      'Checks whether cell A1 is greater than 10 (TRUE or FALSE).',
    ]);
  });

  it('names other sheets, references and unknown functions', () => {
    expect(describeFormula("='Q3 data'!B2").summary).toBe('Shows the value of cell B2 on Q3 data.');
    expect(describeFormula('=Sheet2!A1:A3').summary).toBe('Shows the value of the cells A1:A3 on Sheet2.');
    expect(describeFormula('=FOO(1)').steps).toEqual(['FOO is not a known function, so the cell shows #NAME?.']);
    expect(describeFormula('=(A1+B1)*2').summary).toBe('Multiplies (A1+B1) by 2.');
    expect(describeFormula('=A1&" kg"').summary).toBe('Joins cell A1 and the text " kg" into one text.');
    expect(describeFormula('=A1-B1').summary).toBe('Subtracts cell B1 from cell A1.');
    expect(describeFormula('=2^8').summary).toBe('Raises 2 to the power of 8.');
    expect(describeFormula('=A1<>0').summary).toBe('Checks whether cell A1 differs from 0 (TRUE or FALSE).');
    expect(describeFormula('=42').summary).toBe('Shows 42.');
  });

  it('says when there is nothing to explain', () => {
    expect(describeFormula('42')).toEqual({ ok: false, summary: 'This cell holds a value, not a formula.', steps: [] });
    const broken = describeFormula('=SUM(');
    expect(broken.ok).toBe(false);
    expect(broken.summary).toMatch(/^The formula cannot be read: /);
  });
});
