/**
 * Values in and out of cells: reading what a person types (`parseCellInput`: numbers, percentages, amounts, dates,
 * booleans, text), writing a value for display in a number format (`formatCellValue`, Intl-based), Excel date serial
 * numbers, the TEXT() format strings, and the fill handle's number series (`extendSeries`).
 *
 * Dates are Excel serial numbers in the 1900 system, computed in UTC: serial 1 is 1900-01-01, 45000 is 2023-03-15.
 * From 1900-03-01 (serial 61) the epoch is 1899-12-30; earlier dates are one off from that, as in Excel, whose
 * fictional 1900-02-29 (serial 60) reads here as 1900-02-28.
 *
 * Environment-neutral (main thread and workers).
 */
import { isSheetError, type CellValue } from './values.ts';

/** How a cell's number is shown. `general`: as it is, up to 10 significant digits. */
export type NumberFormatSpec =
  | { readonly kind: 'general' }
  | { readonly kind: 'number'; readonly decimals: number }
  | { readonly kind: 'currency'; readonly currency: string; readonly decimals: number }
  | { readonly kind: 'percent'; readonly decimals: number }
  | { readonly kind: 'date' };

// ── Dates ───────────────────────────────────────────────────────────────────────────────────────────

const DAY_MS = 86_400_000;
const EPOCH_MS = Date.UTC(1899, 11, 30);

/** The serial of a calendar date (month 1–12; out-of-range months and days roll over, as Date.UTC does). */
export function dateToSerial(year: number, month: number, day: number): number {
  const days = Math.round((Date.UTC(year, month - 1, day) - EPOCH_MS) / DAY_MS);
  return days < 61 ? days - 1 : days;
}

/** The calendar date of a serial (its whole part). */
export function serialToDate(serial: number): { readonly year: number; readonly month: number; readonly day: number } {
  const whole = Math.floor(serial);
  const days = whole < 60 ? whole + 1 : whole;
  const date = new Date(EPOCH_MS + days * DAY_MS);
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
}

/** A serial (with its time of day as the fraction) as a UTC Date. */
export function serialToUtcDate(serial: number): Date {
  const { year, month, day } = serialToDate(serial);
  const fraction = serial - Math.floor(serial);
  return new Date(Date.UTC(year, month - 1, day) + Math.round(fraction * DAY_MS));
}

/** The serial (date and time of day) of an instant, read in UTC. */
export function instantToSerial(date: Date): number {
  const midnight = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
  const whole = dateToSerial(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
  return whole + (date.getTime() - midnight) / DAY_MS;
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

// ── Display ─────────────────────────────────────────────────────────────────────────────────────────

const formatters = new Map<string, Intl.NumberFormat | Intl.DateTimeFormat>();

function numberFormatter(locale: string, options: Intl.NumberFormatOptions): Intl.NumberFormat {
  const key = `n|${locale}|${JSON.stringify(options)}`;
  let formatter = formatters.get(key);
  if (formatter === undefined) {
    formatter = new Intl.NumberFormat(locale, options);
    formatters.set(key, formatter);
  }
  return formatter as Intl.NumberFormat;
}

function dateFormatter(locale: string): Intl.DateTimeFormat {
  const key = `d|${locale}`;
  let formatter = formatters.get(key);
  if (formatter === undefined) {
    formatter = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' });
    formatters.set(key, formatter);
  }
  return formatter as Intl.DateTimeFormat;
}

const clampDecimals = (decimals: number): number => Math.min(20, Math.max(0, Math.trunc(decimals)));

/** A number as `general` shows it: up to 10 significant digits, no grouping, an exponent only from 1e15. */
function formatGeneral(value: number, locale: string): string {
  if (value === 0) return '0';
  const abs = Math.abs(value);
  if (abs >= 1e15 || abs < 1e-9) {
    return value
      .toExponential(5)
      .replace(/\.?0+e/, 'e')
      .replace('e+', 'E+')
      .replace('e-', 'E-');
  }
  return numberFormatter(locale, { maximumSignificantDigits: 10, useGrouping: false }).format(value);
}

/** A value as a cell shows it in `format` (undefined: general). Text and booleans ignore number formats. */
export function formatCellValue(value: CellValue, format: NumberFormatSpec | undefined, locale: string): string {
  if (value === null) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  if (isSheetError(value)) return value.code;
  if (!Number.isFinite(value)) return '#NUM!';
  switch (format?.kind) {
    case undefined:
    case 'general':
      return formatGeneral(value, locale);
    case 'number': {
      const decimals = clampDecimals(format.decimals);
      return numberFormatter(locale, { minimumFractionDigits: decimals, maximumFractionDigits: decimals }).format(
        value,
      );
    }
    case 'currency': {
      const decimals = clampDecimals(format.decimals);
      try {
        return numberFormatter(locale, {
          style: 'currency',
          currency: format.currency,
          minimumFractionDigits: decimals,
          maximumFractionDigits: decimals,
        }).format(value);
      } catch {
        return formatGeneral(value, locale);
      }
    }
    case 'percent': {
      const decimals = clampDecimals(format.decimals);
      return numberFormatter(locale, {
        style: 'percent',
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals,
      }).format(value);
    }
    case 'date':
      if (value < 0 || value >= 2_958_466) return formatGeneral(value, locale);
      return dateFormatter(locale).format(serialToUtcDate(value));
  }
}

/** A number as text in arithmetic (`=1/3&""`): up to 15 significant digits, no grouping, `.` decimals. */
export function numberToText(value: number): string {
  if (Number.isInteger(value) && Math.abs(value) < 1e15) return String(value);
  const abs = Math.abs(value);
  if (abs >= 1e15 || abs < 1e-9) return value.toExponential().replace('e+', 'E+').replace('e-', 'E-');
  return String(Number(value.toPrecision(15)));
}

// ── Input ───────────────────────────────────────────────────────────────────────────────────────────

const NUMBER_TEXT = /^[-+]?(?:\d{1,3}(?:,\d{3})+|\d+)?(?:\.\d+)?(?:[eE][-+]?\d+)?$/;
const CURRENCY_SYMBOLS: Readonly<Record<string, string>> = { $: 'USD', '€': 'EUR', '£': 'GBP', '¥': 'JPY' };
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

const decimalsOf = (text: string): number => {
  const dot = text.indexOf('.');
  return dot < 0 ? 0 : text.length - dot - 1;
};

/** A plain number written as people do ("1,234.5", "-3", "1e3"); null when it is not one. */
export function parseNumberText(text: string): number | null {
  const trimmed = text.trim();
  if (trimmed === '' || !/\d/.test(trimmed) || !NUMBER_TEXT.test(trimmed)) return null;
  const value = Number(trimmed.replaceAll(',', ''));
  return Number.isFinite(value) ? value : null;
}

/**
 * What a typed input means: '' is empty; numbers ("1,234.5", "1e3"); "12%" is 0.12 with a percent format; "$5",
 * "€5", "£5" are amounts with a currency format; TRUE/FALSE any case; an ISO date ("2026-10-16") is its serial with
 * a date format; anything else is the text as typed. A leading apostrophe forces text (and is dropped).
 */
export function parseCellInput(text: string): { readonly value: CellValue; readonly format?: NumberFormatSpec } {
  if (text === '') return { value: null };
  if (text.startsWith("'")) return { value: text.slice(1) };
  const trimmed = text.trim();
  const upper = trimmed.toUpperCase();
  if (upper === 'TRUE' || upper === 'FALSE') return { value: upper === 'TRUE' };
  const plain = parseNumberText(trimmed);
  if (plain !== null) return { value: plain };
  if (trimmed.endsWith('%')) {
    const body = trimmed.slice(0, -1).trim();
    const number = parseNumberText(body);
    if (number !== null) {
      return { value: Number((number / 100).toPrecision(15)), format: { kind: 'percent', decimals: decimalsOf(body) } };
    }
  }
  const currency = /^([-+]?)\s*([$€£¥])\s*(.+)$/.exec(trimmed);
  if (currency !== null) {
    const number = parseNumberText(currency[3] ?? '');
    const code = CURRENCY_SYMBOLS[currency[2] ?? ''];
    if (number !== null && code !== undefined && !/^[-+]/.test(currency[3] ?? '')) {
      return {
        value: currency[1] === '-' ? -number : number,
        format: { kind: 'currency', currency: code, decimals: decimalsOf(currency[3] ?? '') },
      };
    }
  }
  const date = ISO_DATE.exec(trimmed);
  if (date !== null) {
    const year = Number(date[1]);
    const month = Number(date[2]);
    const day = Number(date[3]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month) && year >= 1900) {
      return { value: dateToSerial(year, month, day), format: { kind: 'date' } };
    }
  }
  return { value: text };
}

// ── Fill series ─────────────────────────────────────────────────────────────────────────────────────

const PLAIN_NUMBER = /^[-+]?(?:\d+\.?\d*|\.\d+)$/;

/**
 * The fill handle's continuation of `sources` for `count` more cells: when every source is a plain number and
 * there are at least two with one constant step, the arithmetic series (1, 2 → 3, 4…; 10, 7.5 → 5, 2.5…).
 * Otherwise null: the caller copies the sources (shifting formulas).
 */
export function extendSeries(sources: readonly string[], count: number): readonly string[] | null {
  if (sources.length < 2 || count < 1) return null;
  const numbers: number[] = [];
  for (const source of sources) {
    const trimmed = source.trim();
    if (!PLAIN_NUMBER.test(trimmed)) return null;
    numbers.push(Number(trimmed));
  }
  const first = numbers[0] ?? 0;
  const step = (numbers[1] ?? 0) - first;
  for (let i = 1; i < numbers.length; i += 1) {
    const expected = first + step * i;
    if (Math.abs((numbers[i] ?? 0) - expected) > 1e-9 * Math.max(1, Math.abs(expected))) return null;
  }
  const last = numbers[numbers.length - 1] ?? 0;
  return Array.from({ length: count }, (_, i) => String(Number((last + step * (i + 1)).toPrecision(15))));
}

// ── TEXT() format strings ───────────────────────────────────────────────────────────────────────────

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** Rounds half away from zero at `decimals` places (negative: to tens, hundreds…), clearing float noise first. */
export function roundHalfAway(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  const scaled = Number((Math.abs(value) * factor).toPrecision(15));
  return (Math.sign(value) * Math.round(scaled)) / factor;
}

const unquote = (text: string): string => text.replace(/"([^"]*)"/g, '$1').replace(/\\(.)/g, '$1');

function formatDatePattern(serial: number, pattern: string): string {
  const { year, month, day } = serialToDate(serial);
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  const pad = (n: number): string => String(n).padStart(2, '0');
  return unquote(
    pattern.replace(/yyyy|yy|mmmm|mmm|mm|m|dddd|ddd|dd|d|"[^"]*"/gi, (token) => {
      if (token.startsWith('"')) return token;
      switch (token.toLowerCase()) {
        case 'yyyy':
          return String(year);
        case 'yy':
          return pad(year % 100);
        case 'mmmm':
          return MONTHS[month - 1] ?? '';
        case 'mmm':
          return (MONTHS[month - 1] ?? '').slice(0, 3);
        case 'mm':
          return pad(month);
        case 'm':
          return String(month);
        case 'dddd':
          return WEEKDAYS[weekday] ?? '';
        case 'ddd':
          return (WEEKDAYS[weekday] ?? '').slice(0, 3);
        case 'dd':
          return pad(day);
        default:
          return String(day);
      }
    }),
  );
}

function formatNumberPattern(value: number, pattern: string): string {
  const match = /[#0?,.]*[#0?](?:[#0?,.]*)/.exec(pattern);
  if (match === null) return unquote(pattern);
  const prefix = unquote(pattern.slice(0, match.index));
  const suffix = unquote(pattern.slice(match.index + match[0].length));
  const body = match[0];
  const percent = prefix.includes('%') || suffix.includes('%');
  const [intPart = '', fracPart = ''] = body.split('.');
  const grouping = intPart.includes(',');
  const minInt = (intPart.match(/0/g) ?? []).length;
  const maxDecimals = (fracPart.match(/[0#?]/g) ?? []).length;
  const minDecimals = (fracPart.match(/0/g) ?? []).length;
  const scaled = percent ? value * 100 : value;
  const rounded = roundHalfAway(Math.abs(scaled), maxDecimals);
  let [whole = '0', fraction = ''] = rounded.toFixed(maxDecimals).split('.');
  while (fraction.length > minDecimals && fraction.endsWith('0')) fraction = fraction.slice(0, -1);
  whole = whole.replace(/^0+/, '');
  whole = whole.padStart(minInt, '0');
  if (grouping) whole = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const number = body.includes('.') ? `${whole}.${fraction}` : whole;
  const negative = scaled < 0 && rounded !== 0;
  return `${negative ? '-' : ''}${prefix}${number === '' ? '0' : number}${suffix}`;
}

/**
 * TEXT(value, format): Excel format strings for numbers ("0", "0.00", "#,##0", "#,##0.00", "0%", "0.0%",
 * "$#,##0.00") and dates ("yyyy-mm-dd", "dd/mm/yyyy", "mm/dd/yyyy", "mmm d, yyyy", "d mmm yyyy", "dddd"). Only
 * the first section of a `;`-separated format is used.
 */
export function formatWithPattern(value: number, pattern: string): string {
  const section = pattern.split(';')[0] ?? '';
  const withoutQuoted = section.replace(/"[^"]*"/g, '');
  if (/[dy]/i.test(withoutQuoted) || /m{3,}/i.test(withoutQuoted) || /^m{1,2}[^#0]*$/i.test(withoutQuoted)) {
    return formatDatePattern(value, section);
  }
  return formatNumberPattern(value, section);
}
