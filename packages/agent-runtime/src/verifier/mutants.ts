/**
 * Planting mutants (A2b.4, § Harness ideas 3): small bugs in the code a task changed, one at a time, so the task's
 * new tests can show they would catch them. Text-level operators over one line each (a comparison flipped, an
 * arithmetic sign swapped, a boolean or a number changed, `&&` and `||` swapped), never inside a comment line or an
 * import. Deterministic: the same files give the same mutants, spread round-robin over files and lines.
 */
export interface Mutant {
  readonly id: string;
  readonly path: string;
  /** 1-based. */
  readonly line: number;
  readonly operator: string;
  /** The whole file with the one change applied. */
  readonly content: string;
}

export interface MutationSource {
  readonly path: string;
  readonly content: string;
  /** The lines that may be mutated (1-based); null = every line. */
  readonly lines: readonly number[] | null;
}

export type Mutator = (sources: readonly MutationSource[], max: number) => readonly Mutant[];

interface Operator {
  readonly name: string;
  readonly apply: (line: string) => string | null;
}

/** Replaces the first match of `pattern` with `to` (a function of the match), or null when nothing matches. */
const once =
  (pattern: RegExp, to: (match: string) => string) =>
  (line: string): string | null => {
    const found = pattern.exec(line);
    if (found === null) return null;
    return line.slice(0, found.index) + to(found[0]) + line.slice(found.index + found[0].length);
  };

const swap = (map: Readonly<Record<string, string>>) => (match: string) => map[match.trim()] ?? match;

export const OPERATORS: readonly Operator[] = [
  { name: 'flip-equality', apply: once(/[!=]==?/, swap({ '===': '!==', '!==': '===', '==': '!=', '!=': '==' })) },
  {
    name: 'flip-comparison',
    apply: once(/ (<=|>=|<|>) /, (match) => ` ${swap({ '<=': '>', '>=': '<', '<': '>=', '>': '<=' })(match)} `),
  },
  { name: 'swap-arithmetic', apply: once(/ [+\-*] /, (match) => ` ${swap({ '+': '-', '-': '+', '*': '/' })(match)} `) },
  { name: 'swap-logical', apply: once(/ (&&|\|\|) /, (match) => ` ${swap({ '&&': '||', '||': '&&' })(match)} `) },
  { name: 'flip-boolean', apply: once(/\b(true|false)\b/, (match) => (match === 'true' ? 'false' : 'true')) },
  { name: 'change-constant', apply: once(/(?<![\w.$])\d+(?![\w.])/, (match) => String(Number(match) + 1)) },
];

const SKIP_LINE = /^\s*(\/\/|\/?\*|#|import\b|export\s+(\*|\{[^}]*\})\s+from\b|['"]use )/;

/** Every mutant one line can give: one per operator that changes it. */
function lineMutants(line: string): readonly { readonly operator: string; readonly text: string }[] {
  if (SKIP_LINE.test(line) || line.trim() === '') return [];
  const out: { operator: string; text: string }[] = [];
  for (const operator of OPERATORS) {
    const text = operator.apply(line);
    if (text !== null && text !== line) out.push({ operator: operator.name, text });
  }
  return out;
}

/** The default mutator: at most `max` mutants, round-robin over the files, then their lines, then the operators. */
export const textMutator: Mutator = (sources, max) => {
  const perFile = sources.map((source) => {
    const lines = source.content.split('\n');
    const allowed = source.lines === null ? null : new Set(source.lines);
    const candidates: Omit<Mutant, 'id'>[] = [];
    lines.forEach((text, index) => {
      if (allowed !== null && !allowed.has(index + 1)) return;
      for (const mutant of lineMutants(text)) {
        const next = [...lines];
        next[index] = mutant.text;
        candidates.push({ path: source.path, line: index + 1, operator: mutant.operator, content: next.join('\n') });
      }
    });
    return candidates;
  });
  // Each file's share, spread evenly over its lines (so mutants are not all at the top of one file).
  const filled = perFile.filter((list) => list.length > 0).length;
  const quota = filled === 0 ? 0 : Math.ceil(max / filled);
  const spread = perFile.map((list) =>
    list.length <= quota
      ? list
      : Array.from({ length: quota }, (_, k) => list[Math.floor((k * list.length) / quota)] as Omit<Mutant, 'id'>),
  );
  const out: Mutant[] = [];
  for (let round = 0; out.length < max && spread.some((list) => round < list.length); round += 1) {
    for (const list of spread) {
      const candidate = list[round];
      if (candidate !== undefined && out.length < max) out.push({ ...candidate, id: `m${String(out.length + 1)}` });
    }
  }
  return out;
};

const TEST_FILE = /(^|\/)(__tests__\/|tests?\/)|\.(test|spec)\.[cm]?[jt]sx?$/;
const CODE_FILE = /\.([cm]?[jt]sx?|py|rs|go)$/;

/** Changed files mutation testing may plant in: code, not tests. */
export function mutableCode(paths: readonly string[]): readonly string[] {
  return paths.filter((path) => CODE_FILE.test(path) && !TEST_FILE.test(path));
}
