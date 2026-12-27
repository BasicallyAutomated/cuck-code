/**
 * Minimal CSS component-value parser for the local rules.
 *
 * postcss-value-parser is only a transitive dependency here (not resolvable from tools/ under pnpm) and the
 * repo pins its direct dependencies, so this covers exactly what the rules need: words, strings, `,` `/` `*`
 * separators and nested functions, with source offsets relative to the parsed string. Comments are skipped;
 * whitespace only separates nodes.
 */

interface NodeBase {
  /** Offset of the first character in the parsed string. */
  readonly start: number;
  /** Offset one past the last character. */
  readonly end: number;
}

export interface WordNode extends NodeBase {
  readonly type: 'word';
  readonly value: string;
}

export interface StringNode extends NodeBase {
  readonly type: 'string';
  readonly value: string;
}

export interface DivNode extends NodeBase {
  readonly type: 'div';
  readonly value: ',' | '/' | '*';
}

export interface FunctionNode extends NodeBase {
  readonly type: 'function';
  /** Function name as written; '' for a bare parenthesised group (e.g. inside calc()). */
  readonly name: string;
  readonly nodes: readonly ValueNode[];
}

export type ValueNode = WordNode | StringNode | DivNode | FunctionNode;

const WORD_END = /[\s,/*()"']/;

export function parseValue(input: string): ValueNode[] {
  let i = 0;

  const skipComment = (): boolean => {
    if (input.startsWith('/*', i)) {
      const close = input.indexOf('*/', i + 2);
      i = close === -1 ? input.length : close + 2;
      return true;
    }
    return false;
  };

  const readString = (quote: string): StringNode => {
    const start = i;
    i += 1;
    while (i < input.length && input.charAt(i) !== quote) i += input.charAt(i) === '\\' ? 2 : 1;
    const value = input.slice(start + 1, Math.min(i, input.length));
    i = Math.min(i + 1, input.length);
    return { type: 'string', value, start, end: i };
  };

  // url() takes an unquoted URL token that may contain any character except an unescaped `)`.
  const readUrlBody = (): ValueNode[] => {
    while (i < input.length && /\s/.test(input.charAt(i))) i += 1;
    const quote = input.charAt(i);
    if (quote === '"' || quote === "'") return parseList(true);
    const start = i;
    while (i < input.length && input.charAt(i) !== ')') i += input.charAt(i) === '\\' ? 2 : 1;
    const value = input.slice(start, i).trimEnd();
    return value === '' ? [] : [{ type: 'word', value, start, end: start + value.length }];
  };

  const parseList = (nested: boolean): ValueNode[] => {
    const nodes: ValueNode[] = [];
    while (i < input.length) {
      const ch = input.charAt(i);
      if (/\s/.test(ch)) {
        i += 1;
      } else if (skipComment()) {
        // comment consumed
      } else if (ch === ')') {
        if (nested) return nodes;
        i += 1; // stray `)`: invalid CSS that other rules report; ignore it here
      } else if (ch === ',' || ch === '/' || ch === '*') {
        nodes.push({ type: 'div', value: ch, start: i, end: i + 1 });
        i += 1;
      } else if (ch === '"' || ch === "'") {
        nodes.push(readString(ch));
      } else {
        const start = i;
        while (i < input.length && !WORD_END.test(input.charAt(i))) i += input.charAt(i) === '\\' ? 2 : 1;
        const name = input.slice(start, i);
        if (input.charAt(i) === '(') {
          i += 1;
          const children = name.toLowerCase() === 'url' ? readUrlBody() : parseList(true);
          if (input.charAt(i) === ')') i += 1;
          nodes.push({ type: 'function', name, nodes: children, start, end: i });
        } else {
          nodes.push({ type: 'word', value: name, start, end: i });
        }
      }
    }
    return nodes;
  };

  return parseList(false);
}

/** Depth-first walk; return `false` from the callback to skip a function's children. */
export function walkValue(nodes: readonly ValueNode[], visit: (node: ValueNode) => unknown): void {
  for (const node of nodes) {
    const descend = visit(node);
    if (node.type === 'function' && descend !== false) walkValue(node.nodes, visit);
  }
}

/** Splits a function's arguments on top-level commas. */
export function splitArgs(nodes: readonly ValueNode[]): ValueNode[][] {
  const args: ValueNode[][] = [[]];
  for (const node of nodes) {
    if (node.type === 'div' && node.value === ',') args.push([]);
    else args[args.length - 1]?.push(node);
  }
  return args;
}

const DIMENSION = /^([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)(%|[a-z]+)?$/i;

export interface Dimension {
  readonly number: number;
  /** Lowercased unit: '' for a plain number, '%' for a percentage. */
  readonly unit: string;
}

/** Parses `12`, `-0.5`, `50%`, `1.5rem`; undefined for anything that is not a number token. */
export function parseDimension(word: string): Dimension | undefined {
  const match = DIMENSION.exec(word);
  if (match === null) return undefined;
  return { number: Number(match[1]), unit: (match[2] ?? '').toLowerCase() };
}

/** CSS length units (absolute, font-relative, viewport and container units). */
// prettier-ignore
export const LENGTH_UNITS: ReadonlySet<string> = new Set([
  'px', 'cm', 'mm', 'q', 'in', 'pt', 'pc',
  'em', 'rem', 'ex', 'rex', 'ch', 'rch', 'cap', 'rcap', 'ic', 'ric', 'lh', 'rlh',
  'vw', 'vh', 'vi', 'vb', 'vmin', 'vmax',
  'svw', 'svh', 'svi', 'svb', 'svmin', 'svmax',
  'lvw', 'lvh', 'lvi', 'lvb', 'lvmin', 'lvmax',
  'dvw', 'dvh', 'dvi', 'dvb', 'dvmin', 'dvmax',
  'cqw', 'cqh', 'cqi', 'cqb', 'cqmin', 'cqmax',
]);

/** Viewport/container units: `100<unit>` is the whole viewport/container — geometry, not a design value. */
export const FULL_EXTENT_UNITS: ReadonlySet<string> = new Set(
  [...LENGTH_UNITS].filter((unit) => /^(?:[sld]?v|cq)/.test(unit)),
);
