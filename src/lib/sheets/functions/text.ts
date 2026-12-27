/** Text: joining (CONCAT, TEXTJOIN), cutting (LEFT, RIGHT, MID), finding and replacing, case, TEXT and VALUE. */
import { formatWithPattern, parseCellInput } from '../format.ts';
import { isSheetError, type CellValue } from '../values.ts';
import {
  booleanArg,
  cellsOf,
  isRange,
  numberArg,
  optionalNumber,
  scalar,
  textArg,
  toNumber,
  toText,
  VALUE_ERROR,
  wildcardPattern,
  type FnArg,
  type FunctionSpec,
} from './args.ts';

const VARIADIC = Number.POSITIVE_INFINITY;

/** Every argument's text, ranges cell by cell. */
function texts(args: readonly FnArg[]): string[] | CellValue {
  const parts: string[] = [];
  for (const arg of args) {
    for (const value of isRange(arg) ? cellsOf(arg) : [arg]) {
      const text = toText(value);
      if (isSheetError(text)) return text;
      parts.push(text);
    }
  }
  return parts;
}

function textFn(name: string, summary: string, fn: (text: string) => CellValue): FunctionSpec {
  return {
    name,
    minArgs: 1,
    maxArgs: 1,
    category: 'text',
    summary,
    evaluate: ([value]) => {
      const text = textArg(value);
      return isSheetError(text) ? text : fn(text);
    },
  };
}

const count = (value: number | CellValue): number | null =>
  typeof value === 'number' && value >= 0 ? Math.trunc(value) : null;

function properCase(text: string): string {
  return text.toLowerCase().replace(/(^|[^\p{L}\p{N}'])(\p{L})/gu, (_, before: string, letter: string) => {
    return before + letter.toUpperCase();
  });
}

/** FIND / SEARCH: the 1-based position of `needle` in `haystack` from `start`, or #VALUE!. */
function position(needle: string, haystack: string, start: number, insensitive: boolean): CellValue {
  if (start < 1 || start > haystack.length + 1) return VALUE_ERROR;
  if (!insensitive) {
    const found = haystack.indexOf(needle, start - 1);
    return found < 0 ? VALUE_ERROR : found + 1;
  }
  const pattern = wildcardPattern(needle);
  const unanchored = new RegExp(pattern.source.slice(1, -1), 'i');
  const rest = haystack.slice(start - 1);
  const match = unanchored.exec(rest);
  return match === null ? VALUE_ERROR : start + match.index;
}

export const TEXT_FUNCTIONS: readonly FunctionSpec[] = [
  {
    name: 'CONCAT',
    minArgs: 1,
    maxArgs: VARIADIC,
    category: 'text',
    summary: 'joins the texts together',
    evaluate: (args) => {
      const parts = texts(args);
      return Array.isArray(parts) ? parts.join('') : parts;
    },
  },
  {
    name: 'CONCATENATE',
    minArgs: 1,
    maxArgs: VARIADIC,
    category: 'text',
    summary: 'joins the texts together',
    evaluate: (args) => {
      const parts = texts(args.map(scalar));
      return Array.isArray(parts) ? parts.join('') : parts;
    },
  },
  {
    name: 'TEXTJOIN',
    minArgs: 3,
    maxArgs: VARIADIC,
    category: 'text',
    summary: 'joins the texts with a separator',
    evaluate: ([separator, ignoreEmpty, ...rest]) => {
      const glue = textArg(separator);
      if (isSheetError(glue)) return glue;
      const skip = booleanArg(ignoreEmpty);
      if (isSheetError(skip)) return skip;
      const parts = texts(rest);
      if (!Array.isArray(parts)) return parts;
      return (skip ? parts.filter((part) => part !== '') : parts).join(glue);
    },
  },
  {
    name: 'LEFT',
    minArgs: 1,
    maxArgs: 2,
    category: 'text',
    summary: 'takes characters from the start of a text',
    evaluate: ([value, length]) => {
      const text = textArg(value);
      const n = count(optionalNumber(length, 1));
      if (isSheetError(text)) return text;
      return n === null ? VALUE_ERROR : text.slice(0, n);
    },
  },
  {
    name: 'RIGHT',
    minArgs: 1,
    maxArgs: 2,
    category: 'text',
    summary: 'takes characters from the end of a text',
    evaluate: ([value, length]) => {
      const text = textArg(value);
      const n = count(optionalNumber(length, 1));
      if (isSheetError(text)) return text;
      if (n === null) return VALUE_ERROR;
      return n === 0 ? '' : text.slice(Math.max(0, text.length - n));
    },
  },
  {
    name: 'MID',
    minArgs: 3,
    maxArgs: 3,
    category: 'text',
    summary: 'takes characters from the middle of a text',
    evaluate: ([value, start, length]) => {
      const text = textArg(value);
      if (isSheetError(text)) return text;
      const from = numberArg(start);
      const n = count(numberArg(length));
      if (isSheetError(from) || from < 1 || n === null) return VALUE_ERROR;
      return text.slice(Math.trunc(from) - 1, Math.trunc(from) - 1 + n);
    },
  },
  textFn('LEN', 'counts the characters of a text', (text) => text.length),
  textFn('UPPER', 'writes a text in capitals', (text) => text.toUpperCase()),
  textFn('LOWER', 'writes a text in small letters', (text) => text.toLowerCase()),
  textFn('PROPER', 'capitalises the first letter of each word', properCase),
  textFn('TRIM', 'removes extra spaces from a text', (text) => text.replace(/ +/g, ' ').trim()),
  {
    name: 'TEXT',
    minArgs: 2,
    maxArgs: 2,
    category: 'text',
    summary: 'writes a number in a format',
    evaluate: ([value, format]) => {
      const pattern = textArg(format);
      if (isSheetError(pattern)) return pattern;
      const raw = scalar(value);
      if (isSheetError(raw)) return raw;
      if (typeof raw === 'string' && isSheetError(toNumber(raw))) return raw;
      const number = toNumber(raw);
      return isSheetError(number) ? number : formatWithPattern(number, pattern);
    },
  },
  {
    name: 'VALUE',
    minArgs: 1,
    maxArgs: 1,
    category: 'text',
    summary: 'turns a text into a number',
    evaluate: ([value]) => {
      const raw = scalar(value);
      if (typeof raw === 'number') return raw;
      if (raw === null) return 0;
      const text = toText(raw);
      if (isSheetError(text)) return text;
      const parsed = parseCellInput(text.trim()).value;
      return typeof parsed === 'number' ? parsed : VALUE_ERROR;
    },
  },
  {
    name: 'FIND',
    minArgs: 2,
    maxArgs: 3,
    category: 'text',
    summary: 'finds a text inside another (case-sensitive)',
    evaluate: ([needle, haystack, start]) => {
      const a = textArg(needle);
      const b = textArg(haystack);
      const from = optionalNumber(start, 1);
      if (isSheetError(a)) return a;
      if (isSheetError(b)) return b;
      return isSheetError(from) ? from : position(a, b, Math.trunc(from), false);
    },
  },
  {
    name: 'SEARCH',
    minArgs: 2,
    maxArgs: 3,
    category: 'text',
    summary: 'finds a text inside another (any case, wildcards allowed)',
    evaluate: ([needle, haystack, start]) => {
      const a = textArg(needle);
      const b = textArg(haystack);
      const from = optionalNumber(start, 1);
      if (isSheetError(a)) return a;
      if (isSheetError(b)) return b;
      return isSheetError(from) ? from : position(a, b, Math.trunc(from), true);
    },
  },
  {
    name: 'SUBSTITUTE',
    minArgs: 3,
    maxArgs: 4,
    category: 'text',
    summary: 'replaces a text with another',
    evaluate: ([value, old, replacement, instance]) => {
      const text = textArg(value);
      const from = textArg(old);
      const to = textArg(replacement);
      if (isSheetError(text)) return text;
      if (isSheetError(from)) return from;
      if (isSheetError(to)) return to;
      if (from === '') return text;
      if (instance === undefined || scalar(instance) === null) return text.split(from).join(to);
      const nth = numberArg(instance);
      if (isSheetError(nth) || nth < 1) return VALUE_ERROR;
      let index = -1;
      for (let i = 0; i < Math.trunc(nth); i += 1) {
        index = text.indexOf(from, index + 1);
        if (index < 0) return text;
      }
      return text.slice(0, index) + to + text.slice(index + from.length);
    },
  },
  {
    name: 'REPLACE',
    minArgs: 4,
    maxArgs: 4,
    category: 'text',
    summary: 'replaces characters at a position',
    evaluate: ([value, start, length, replacement]) => {
      const text = textArg(value);
      const from = numberArg(start);
      const n = count(numberArg(length));
      const to = textArg(replacement);
      if (isSheetError(text)) return text;
      if (isSheetError(to)) return to;
      if (isSheetError(from) || from < 1 || n === null) return VALUE_ERROR;
      const index = Math.trunc(from) - 1;
      return text.slice(0, index) + to + text.slice(index + n);
    },
  },
  {
    name: 'REPT',
    minArgs: 2,
    maxArgs: 2,
    category: 'text',
    summary: 'repeats a text',
    evaluate: ([value, times]) => {
      const text = textArg(value);
      const n = count(numberArg(times));
      if (isSheetError(text)) return text;
      if (n === null || text.length * n > 32_767) return VALUE_ERROR;
      return text.repeat(n);
    },
  },
  {
    name: 'EXACT',
    minArgs: 2,
    maxArgs: 2,
    category: 'text',
    summary: 'checks whether two texts are exactly the same',
    evaluate: ([a, b]) => {
      const x = textArg(a);
      const y = textArg(b);
      if (isSheetError(x)) return x;
      return isSheetError(y) ? y : x === y;
    },
  },
];
