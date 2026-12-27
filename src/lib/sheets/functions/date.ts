/**
 * Dates, as Excel serial numbers (./format.ts): TODAY and NOW (volatile: they read `ctx.now()`, in UTC), DATE,
 * YEAR/MONTH/DAY, WEEKDAY, EDATE, EOMONTH, DAYS.
 */
import { dateToSerial, daysInMonth, instantToSerial, serialToDate } from '../format.ts';
import { isSheetError, type CellValue } from '../values.ts';
import { NUM_ERROR, numberArg, optionalNumber, type FnArg, type FunctionSpec } from './args.ts';

/** The last serial Excel accepts (9999-12-31). */
const MAX_SERIAL = 2_958_465;

function dateArg(arg: FnArg | undefined): number | CellValue {
  const serial = numberArg(arg);
  if (isSheetError(serial)) return serial;
  return serial < 0 || serial > MAX_SERIAL ? NUM_ERROR : serial;
}

function part(name: string, summary: string, pick: (date: ReturnType<typeof serialToDate>) => number): FunctionSpec {
  return {
    name,
    minArgs: 1,
    maxArgs: 1,
    category: 'date',
    summary,
    evaluate: ([value]) => {
      const serial = dateArg(value);
      return typeof serial === 'number' ? pick(serialToDate(serial)) : serial;
    },
  };
}

/** The serial `months` months after `serial`, on the same day (clamped to the month's end) or on its last day. */
function addMonths(serial: number, months: number, endOfMonth: boolean): CellValue {
  const { year, month, day } = serialToDate(serial);
  const total = year * 12 + (month - 1) + Math.trunc(months);
  const targetYear = Math.floor(total / 12);
  const targetMonth = (total % 12) + 1;
  const last = daysInMonth(targetYear, targetMonth);
  const result = dateToSerial(targetYear, targetMonth, endOfMonth ? last : Math.min(day, last));
  return result < 0 || result > MAX_SERIAL ? NUM_ERROR : result;
}

export const DATE_FUNCTIONS: readonly FunctionSpec[] = [
  {
    name: 'TODAY',
    minArgs: 0,
    maxArgs: 0,
    category: 'date',
    summary: 'gives today’s date',
    volatile: true,
    evaluate: (_args, ctx) => Math.floor(instantToSerial(ctx.now())),
  },
  {
    name: 'NOW',
    minArgs: 0,
    maxArgs: 0,
    category: 'date',
    summary: 'gives the current date and time',
    volatile: true,
    evaluate: (_args, ctx) => instantToSerial(ctx.now()),
  },
  {
    name: 'DATE',
    minArgs: 3,
    maxArgs: 3,
    category: 'date',
    summary: 'makes a date from a year, a month and a day',
    evaluate: ([year, month, day]) => {
      const y = numberArg(year);
      const m = numberArg(month);
      const d = numberArg(day);
      if (isSheetError(y)) return y;
      if (isSheetError(m)) return m;
      if (isSheetError(d)) return d;
      const fullYear = Math.trunc(y) < 1900 ? Math.trunc(y) + 1900 : Math.trunc(y);
      if (Math.trunc(y) < 0 || fullYear > 9999) return NUM_ERROR;
      const serial = dateToSerial(fullYear, Math.trunc(m), Math.trunc(d));
      return serial < 0 || serial > MAX_SERIAL ? NUM_ERROR : serial;
    },
  },
  part('YEAR', 'gives the year of a date', (date) => date.year),
  part('MONTH', 'gives the month of a date (1 to 12)', (date) => date.month),
  part('DAY', 'gives the day of the month of a date', (date) => date.day),
  {
    name: 'WEEKDAY',
    minArgs: 1,
    maxArgs: 2,
    category: 'date',
    summary: 'gives the day of the week of a date',
    evaluate: ([value, type]) => {
      const serial = dateArg(value);
      if (typeof serial !== 'number') return serial;
      const mode = optionalNumber(type, 1);
      if (isSheetError(mode)) return mode;
      const { year, month, day } = serialToDate(serial);
      const sunday0 = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
      switch (Math.trunc(mode)) {
        case 1:
          return sunday0 + 1;
        case 2:
          return ((sunday0 + 6) % 7) + 1;
        case 3:
          return (sunday0 + 6) % 7;
        default:
          return NUM_ERROR;
      }
    },
  },
  {
    name: 'EDATE',
    minArgs: 2,
    maxArgs: 2,
    category: 'date',
    summary: 'moves a date by a number of months',
    evaluate: ([start, months]) => {
      const serial = dateArg(start);
      const n = numberArg(months);
      if (typeof serial !== 'number') return serial;
      return isSheetError(n) ? n : addMonths(serial, n, false);
    },
  },
  {
    name: 'EOMONTH',
    minArgs: 2,
    maxArgs: 2,
    category: 'date',
    summary: 'gives the last day of the month a number of months away',
    evaluate: ([start, months]) => {
      const serial = dateArg(start);
      const n = numberArg(months);
      if (typeof serial !== 'number') return serial;
      return isSheetError(n) ? n : addMonths(serial, n, true);
    },
  },
  {
    name: 'DAYS',
    minArgs: 2,
    maxArgs: 2,
    category: 'date',
    summary: 'counts the days between two dates',
    evaluate: ([end, start]) => {
      const a = dateArg(end);
      const b = dateArg(start);
      if (typeof a !== 'number') return a;
      if (typeof b !== 'number') return b;
      return Math.floor(a) - Math.floor(b);
    },
  },
];
