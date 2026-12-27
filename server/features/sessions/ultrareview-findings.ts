/**
 * An Ultrareview's findings, read from what `claude ultrareview --json` prints (its `bugs.json` payload). The payload's
 * shape is not documented, so it is read DEFENSIVELY: a list at the top, or the first list under a known key
 * (`bugs`, `findings`, `issues`, `results`, `comments`); each finding's file, line, severity, title and description
 * under the names a reviewer commonly uses, every one of them optional but the title (an untitled finding keeps its
 * description). Anything else is ignored, never trusted: every text is capped, and a payload that is not JSON or
 * holds no list reads as "not read" (null), so the page shows what was printed instead.
 */
import { MAX_ULTRAREVIEW_FINDINGS, type CodeUltrareviewFinding } from '../../../src/api/contract/index.ts';

const LIST_KEYS = ['bugs', 'findings', 'issues', 'results', 'comments', 'items'] as const;
const FILE_KEYS = ['file', 'path', 'filename', 'file_path', 'filePath', 'location'] as const;
const LINE_KEYS = ['line', 'start_line', 'startLine', 'line_start', 'lineStart', 'lines', 'line_range'] as const;
const SEVERITY_KEYS = ['severity', 'level', 'priority', 'impact'] as const;
const TITLE_KEYS = ['title', 'summary', 'name', 'headline', 'short_description', 'shortDescription'] as const;
const DESCRIPTION_KEYS = [
  'description',
  'explanation',
  'details',
  'detail',
  'body',
  'message',
  'reason',
  'rationale',
] as const;

const CAPS = { file: 1000, severity: 80, title: 500, description: 20_000 } as const;

type Json = Readonly<Record<string, unknown>>;

const isRecord = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const text = (value: unknown, cap: number): string | null => {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value).slice(0, cap);
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed.slice(0, cap);
};

const first = (item: Json, keys: readonly string[], read: (value: unknown) => string | null): string | null => {
  for (const key of keys) {
    const found = read(item[key]);
    if (found !== null) return found;
  }
  return null;
};

/** A line: a number, `"12"`, `"12-14"`, `"L12"`, or `{ start: 12 }`. */
function lineOf(value: unknown): number | null {
  if (typeof value === 'number') return Number.isInteger(value) && value >= 0 ? value : null;
  if (typeof value === 'string') {
    const match = /\d+/.exec(value);
    return match === null ? null : Number(match[0]);
  }
  if (isRecord(value)) return lineOf(value['start'] ?? value['line'] ?? value['from']);
  if (Array.isArray(value)) return lineOf(value[0]);
  return null;
}

/** A file: a string, or a location object (`{ file, line }`, `{ path, start_line }`). */
const fileOf = (value: unknown): string | null =>
  isRecord(value)
    ? first(value, ['file', 'path', 'filename', 'uri'], (inner) => text(inner, CAPS.file))
    : text(value, CAPS.file);

function findingOf(item: unknown): CodeUltrareviewFinding | null {
  if (typeof item === 'string') return text(item, CAPS.title) === null ? null : finding({ title: item });
  if (!isRecord(item)) return null;
  return finding(item);
}

function finding(item: Json): CodeUltrareviewFinding | null {
  const file = first(item, FILE_KEYS, fileOf);
  const location = isRecord(item['location']) ? item['location'] : null;
  let line: number | null = null;
  for (const key of LINE_KEYS) {
    line = lineOf(item[key]);
    if (line !== null) break;
  }
  if (line === null && location !== null)
    for (const key of LINE_KEYS) {
      line = lineOf(location[key]);
      if (line !== null) break;
    }
  const severity = first(item, SEVERITY_KEYS, (value) => text(value, CAPS.severity));
  const description = first(item, DESCRIPTION_KEYS, (value) => text(value, CAPS.description));
  const title = first(item, TITLE_KEYS, (value) => text(value, CAPS.title)) ?? '';
  if (title === '' && description === null && file === null) return null;
  return { file, line, severity, title, description };
}

const isList = (value: unknown): value is readonly unknown[] => Array.isArray(value);

/** The list a payload holds, or null when it holds none. */
function listOf(payload: unknown): readonly unknown[] | null {
  if (isList(payload)) return payload;
  if (!isRecord(payload)) return null;
  for (const key of LIST_KEYS) {
    const value = payload[key];
    if (isList(value)) return value;
    // `{ "result": { "bugs": [...] } }`: one level down.
    if (isRecord(value)) {
      const inner = listOf(value);
      if (inner !== null) return inner;
    }
  }
  for (const key of ['result', 'review', 'data'] as const) {
    const inner = listOf(payload[key]);
    if (inner !== null) return inner;
  }
  return null;
}

export interface ReadFindings {
  /** At most `MAX_ULTRAREVIEW_FINDINGS`, in the payload's order. */
  readonly findings: readonly CodeUltrareviewFinding[];
  /** How many the payload held. */
  readonly total: number;
}

/** The findings of `stdout` (what `--json` printed), or null when they cannot be read from it. */
export function readFindings(stdout: string): ReadFindings | null {
  const trimmed = stdout.trim();
  if (trimmed === '') return null;
  let payload: unknown;
  try {
    payload = JSON.parse(trimmed);
  } catch {
    // Progress can leak onto stdout before the payload: the last line that parses is the payload.
    const last = trimmed
      .split('\n')
      .reverse()
      .find((line) => line.trim().startsWith('{') || line.trim().startsWith('['));
    if (last === undefined) return null;
    try {
      payload = JSON.parse(last);
    } catch {
      return null;
    }
  }
  const list = listOf(payload);
  if (list === null) return null;
  const all = list.flatMap((item) => {
    const found = findingOf(item);
    return found === null ? [] : [found];
  });
  return { findings: all.slice(0, MAX_ULTRAREVIEW_FINDINGS), total: all.length };
}
