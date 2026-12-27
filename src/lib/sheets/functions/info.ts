/** Information: ISBLANK, ISNUMBER, ISTEXT, ISLOGICAL, ISERROR, ISERR, ISNA, NA. They accept error arguments. */
import { isSheetError, type CellValue } from '../values.ts';
import { NA_ERROR, scalar, type FunctionSpec } from './args.ts';

function is(name: string, summary: string, test: (value: CellValue) => boolean): FunctionSpec {
  return {
    name,
    minArgs: 1,
    maxArgs: 1,
    category: 'info',
    summary,
    acceptsErrors: true,
    evaluate: ([value]) => test(scalar(value)),
  };
}

export const INFO_FUNCTIONS: readonly FunctionSpec[] = [
  is('ISBLANK', 'checks whether a cell is empty', (value) => value === null),
  is('ISNUMBER', 'checks whether a value is a number', (value) => typeof value === 'number'),
  is('ISTEXT', 'checks whether a value is text', (value) => typeof value === 'string'),
  is('ISLOGICAL', 'checks whether a value is TRUE or FALSE', (value) => typeof value === 'boolean'),
  is('ISERROR', 'checks whether a value is an error', isSheetError),
  is(
    'ISERR',
    'checks whether a value is an error other than #N/A',
    (value) => isSheetError(value) && value.code !== '#N/A',
  ),
  is('ISNA', 'checks whether a value is #N/A', (value) => isSheetError(value) && value.code === '#N/A'),
  { name: 'NA', minArgs: 0, maxArgs: 0, category: 'info', summary: 'gives the #N/A error', evaluate: () => NA_ERROR },
];
