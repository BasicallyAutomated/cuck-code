/**
 * TAP (13/14) → test suites: `ok` / `not ok` test points (with `# SKIP` / `# TODO` directives), indented subtests
 * (a point whose deeper points come right before it is their suite: node's `--test-reporter=tap`, tap, tape), and
 * the YAML diagnostics block of a failure (`error`/`message`, `expected`, `actual`, `location`/`at`, `stack`,
 * `duration_ms`).
 */
import type { TestCase, TestFailure, TestSuite } from '../protocol/tools.ts';
import { capText, locationIn, type Relativize } from './common.ts';

interface Point {
  readonly indent: number;
  readonly ok: boolean;
  readonly name: string;
  readonly directive: 'skip' | 'todo' | null;
  readonly yaml: Readonly<Record<string, string>>;
}

const POINT = /^(\s*)(not ok|ok)\b\s*(\d+)?\s*(?:-\s*)?(.*?)\s*(?:#\s*(SKIP|TODO)\b.*)?$/i;

/** The flat `key: value` pairs of a YAML diagnostics block (nested maps flattened as `a.b`; `|` blocks kept). */
function parseYaml(lines: readonly string[]): Record<string, string> {
  const out: Record<string, string> = {};
  const prefixes: { indent: number; key: string }[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    const match = /^(\s*)([A-Za-z_][\w-]*):\s*(.*)$/.exec(line);
    if (!match) continue;
    const indent = match[1]?.length ?? 0;
    while (prefixes.length > 0 && (prefixes.at(-1)?.indent ?? 0) >= indent) prefixes.pop();
    const key = [...prefixes.map((prefix) => prefix.key), match[2] ?? ''].join('.');
    let value = match[3] ?? '';
    if (value === '') {
      prefixes.push({ indent, key: match[2] ?? '' });
      continue;
    }
    if (/^[|>][-+]?$/.test(value)) {
      const block: string[] = [];
      while (
        i + 1 < lines.length &&
        ((lines[i + 1] ?? '').trim() === '' ||
          (/^\s/.test(lines[i + 1] ?? '') && (lines[i + 1] ?? '').search(/\S/) > indent))
      ) {
        i += 1;
        block.push(lines[i] ?? '');
      }
      const strip = Math.min(...block.filter((l) => l.trim() !== '').map((l) => l.search(/\S/)));
      value = block
        .map((l) => l.slice(Number.isFinite(strip) ? strip : 0))
        .join('\n')
        .trimEnd();
    } else if (/^'.*'$/.test(value)) value = value.slice(1, -1).replace(/''/g, "'");
    else if (/^".*"$/.test(value)) value = value.slice(1, -1).replace(/\\n/g, '\n').replace(/\\"/g, '"');
    out[key] = value;
  }
  return out;
}

function readPoints(output: string): Point[] {
  const lines = output.replace(/\r\n/g, '\n').split('\n');
  const points: Point[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const match = POINT.exec(lines[i] ?? '');
    if (!match) continue;
    const indent = match[1]?.length ?? 0;
    let yaml: Record<string, string> = {};
    const next = lines[i + 1] ?? '';
    if (/^\s*---\s*$/.test(next)) {
      const block: string[] = [];
      let j = i + 2;
      while (j < lines.length && !/^\s*\.\.\.\s*$/.test(lines[j] ?? '')) {
        block.push(lines[j] ?? '');
        j += 1;
      }
      yaml = parseYaml(block);
      i = j;
    }
    const directive = match[5]?.toLowerCase();
    points.push({
      indent,
      ok: match[2]?.toLowerCase() === 'ok',
      name: (match[4] ?? '').trim(),
      directive: directive === 'skip' ? 'skip' : directive === 'todo' ? 'todo' : null,
      yaml,
    });
  }
  return points;
}

function failureOf(point: Point, relativize: Relativize): TestFailure {
  const { yaml } = point;
  const message = yaml['error'] ?? yaml['message'] ?? yaml['failureType'] ?? 'failed';
  const where = yaml['location'] ?? yaml['at'] ?? yaml['at.file'];
  const stack = yaml['stack'];
  const location =
    (where === undefined ? undefined : locationIn(where, relativize)) ??
    (stack === undefined ? undefined : locationIn(stack, relativize));
  return {
    message: capText(message.split('\n')[0] ?? message, 1_000),
    ...(stack === undefined ? {} : { stack: capText(stack, 4_096) }),
    ...(yaml['expected'] === undefined ? {} : { expected: capText(yaml['expected'], 1_000) }),
    ...(yaml['actual'] === undefined ? {} : { actual: capText(yaml['actual'], 1_000) }),
    ...(location === undefined ? {} : { location }),
  };
}

/** Null when the output has no test points (not TAP). */
export function parseTap(output: string, relativize: Relativize = (path) => path): TestSuite[] | null {
  const points = readPoints(output);
  if (points.length === 0) return null;
  // A point closes the deeper points before it: they are its children.
  interface Node {
    readonly point: Point;
    readonly children: Node[];
  }
  const pending: Node[] = [];
  for (const point of points) {
    const children: Node[] = [];
    while (pending.length > 0 && (pending.at(-1)?.point.indent ?? 0) > point.indent) {
      const child = pending.pop();
      if (child) children.unshift(child);
    }
    pending.push({ point, children });
  }
  const suites = new Map<string, TestCase[]>();
  const visit = (node: Node, path: readonly string[], suite: string): void => {
    const names = [...path, node.point.name];
    if (node.children.length > 0 || node.point.yaml['type'] === 'suite') {
      for (const child of node.children) visit(child, names, suite);
      return;
    }
    const duration = Number(node.point.yaml['duration_ms']);
    const status =
      node.point.directive === 'skip'
        ? 'skipped'
        : node.point.directive === 'todo'
          ? 'todo'
          : node.point.ok
            ? 'passed'
            : 'failed';
    const testCase: TestCase = {
      name: node.point.name,
      fullName: names.join(' › '),
      status,
      durationMs: Number.isFinite(duration) ? Math.round(duration) : 0,
      ...(status === 'failed' ? { failure: failureOf(node.point, relativize) } : {}),
    };
    const list = suites.get(suite) ?? [];
    list.push(testCase);
    suites.set(suite, list);
  };
  for (const node of pending) visit(node, [], node.children.length > 0 ? node.point.name : '');
  return [...suites].map(([name, cases]) => ({ name, cases }));
}
