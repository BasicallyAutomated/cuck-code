/**
 * The host boundary (A2.34): the runtime, the two UI kits and the tool host import no host code. From every source
 * file of each package, the import graph (every edge kind, type-only included: a published package's types must
 * resolve in a host that is not this repo) reaches nothing under `server/`, `src/`, `packages/cli/` or `src-tauri/`.
 *
 * The graph is the one `pnpm affected` reads (scripts/lib/affected/graph.ts). Negative controls: for each package, an
 * import of the server's db port planted (in memory only) in one of its files is found, with its chain; and each
 * package's walk provably leaves its own folder, so a walk that resolved nothing cannot pass by being empty.
 */
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildGraph, closure, importChain, type EdgeKind } from '../../../scripts/lib/affected/graph.ts';

const ROOT = path.resolve(import.meta.dirname, '../../..');
const FORBIDDEN = ['server/', 'src/', 'packages/cli/', 'src-tauri/'] as const;
const ALL_KINDS: ReadonlySet<EdgeKind> = new Set(['static', 'dynamic', 'path', 'read', 'type']);
const PLANTED = 'server/core/db/port.ts';

interface Boundary {
  readonly name: string;
  readonly dir: string;
  /** A file of the package the negative control plants its import in. */
  readonly plantIn: string;
  /** A file outside the package's own folder its walk must reach (proof that resolution worked). */
  readonly reaches: string | null;
}

const PACKAGES: readonly Boundary[] = [
  {
    name: '@cuckcode/agent-runtime',
    dir: 'packages/agent-runtime',
    plantIn: 'packages/agent-runtime/src/index.ts',
    reaches: 'packages/tool-host/src/protocol/index.ts',
  },
  {
    name: '@cuckcode/ui',
    dir: 'packages/ui',
    plantIn: 'packages/ui/src/index.ts',
    reaches: null,
  },
  {
    name: '@cuckcode/chat-ui',
    dir: 'packages/chat-ui',
    plantIn: 'packages/chat-ui/src/index.ts',
    reaches: 'packages/ui/src/contract/app-contract.generated.ts',
  },
  {
    name: '@cuckcode/tool-host',
    dir: 'packages/tool-host',
    plantIn: 'packages/tool-host/src/protocol/index.ts',
    reaches: null,
  },
];

const CODE = /\.(?:ts|tsx|mts|js|mjs|css)$/;
const TEST = /\.(?:test|browser\.test|spec)\.(?:ts|tsx)$/;

function walk(dir: string, out: string[]): void {
  if (!existsSync(path.join(ROOT, dir))) return;
  for (const entry of readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name.startsWith('.')) continue;
    const rel = `${dir}/${entry.name}`;
    if (entry.isDirectory()) walk(rel, out);
    else if (CODE.test(entry.name) || entry.name === 'package.json') out.push(rel);
  }
}

/** The packages' files (and every workspace package.json, for name resolution): the forbidden trees are not walked. */
const FILES: readonly string[] = (() => {
  const out: string[] = [];
  walk('packages', out);
  if (existsSync(path.join(ROOT, PLANTED))) out.push(PLANTED);
  return out;
})();

/** A package's shipped sources: what a host would load (its tests excluded; they run in this repo only). */
function sources(pkg: Boundary): string[] {
  return FILES.filter(
    (file) =>
      file.startsWith(`${pkg.dir}/`) &&
      !file.endsWith('package.json') &&
      !TEST.test(file) &&
      !file.startsWith(`${pkg.dir}/test/`) &&
      !file.startsWith(`${pkg.dir}/conformance/`),
  );
}

const read = (file: string): string | null => {
  const abs = path.join(ROOT, file);
  return existsSync(abs) ? readFileSync(abs, 'utf8') : null;
};

let base: ReturnType<typeof buildGraph> | null = null;
const baseGraph = (): ReturnType<typeof buildGraph> => (base ??= buildGraph(ROOT, FILES, read));

function reach(pkg: Boundary, plant: boolean) {
  const reader = (file: string): string | null => {
    const text = read(file);
    if (!plant || file !== pkg.plantIn || text === null) return text;
    const spec = path.posix.relative(path.posix.dirname(file), PLANTED);
    return `import '${spec.startsWith('.') ? spec : `./${spec}`}';\n${text}`;
  };
  const graph = plant ? buildGraph(ROOT, FILES, reader) : baseGraph();
  const starts = sources(pkg);
  const reached = closure(starts, graph.deps, ALL_KINDS);
  const violations = [...reached].filter((file) => FORBIDDEN.some((prefix) => file.startsWith(prefix))).sort();
  const chains = violations.map((target) => {
    for (const start of starts) {
      const chain = importChain(graph, start, target, ALL_KINDS);
      if (chain !== null) return chain.join(' → ');
    }
    return target;
  });
  return { reached, violations, chains, starts };
}

describe('host boundary (A2.34)', () => {
  for (const pkg of PACKAGES) {
    describe(pkg.name, () => {
      it('reaches no server, app, CLI or desktop code', () => {
        const { violations, chains, starts } = reach(pkg, false);
        expect(starts.length).toBeGreaterThan(0);
        expect(chains).toEqual([]);
        expect(violations).toEqual([]);
      });

      it('negative control: a planted import of server code is refused, with its chain', () => {
        const { violations, chains } = reach(pkg, true);
        expect(violations).toContain(PLANTED);
        expect(chains.some((chain) => chain.startsWith(pkg.plantIn) || chain.includes(pkg.plantIn))).toBe(true);
      });

      if (pkg.reaches !== null) {
        const target = pkg.reaches;
        it(`resolves across packages (reaches ${target})`, () => {
          expect(reach(pkg, false).reached.has(target)).toBe(true);
        });
      }
    });
  }
});
