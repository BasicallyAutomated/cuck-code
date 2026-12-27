/**
 * Test results on Node: run the project's test command, then read a JUnit XML report when the host is told where
 * the runner writes one (`junitPath`, e.g. vitest `--reporter=junit --outputFile=reports/junit.xml`), else parse
 * TAP from its stdout (node `--test-reporter=tap`, tap, tape), else none (the exit code decides).
 */
import path from 'node:path';
import { decodeText } from '../lib/text.ts';
import { parseJunit } from '../reports/junit.ts';
import { parseTap } from '../reports/tap.ts';
import { normalizeRelative } from '../policy/paths.ts';
import type { HostFileSystem, HostTestAdapter, TestCollectInput, TestCollectResult } from '../host/types.ts';

export interface NodeTestOptions {
  /** The command `test.run` runs by default (e.g. `pnpm test`, `node --test --test-reporter=tap`). */
  readonly command?: string;
  /** Root-relative path of the JUnit XML report the command writes. */
  readonly junitPath?: string;
  /**
   * Where the commands see the root, when they run elsewhere (a sandbox's `/work`): absolute paths a runner prints
   * under it are mapped back into the project.
   */
  readonly printedRoot?: string;
}

/**
 * What the adapter needs of the files: the root, and a printed path mapped back into the project. A `NodeFs` is one;
 * a host whose files are elsewhere (an SSH machine) passes its own, with that machine's path rules.
 */
export interface TestFiles {
  readonly root: string;
  relativize(printed: string, cwd?: string): string | undefined;
}

export class NodeTestAdapter implements HostTestAdapter {
  readonly defaultCommand: string | null;
  readonly #fs: TestFiles;
  readonly #junitPath: string | undefined;
  readonly #printedRoot: string | undefined;

  constructor(fs: TestFiles, options: NodeTestOptions) {
    this.#fs = fs;
    this.defaultCommand = options.command ?? null;
    this.#junitPath = options.junitPath === undefined ? undefined : normalizeRelative(options.junitPath);
    this.#printedRoot = options.printedRoot?.replace(/\/+$/, '');
  }

  async collect(run: TestCollectInput, fs: HostFileSystem): Promise<TestCollectResult> {
    const relativize = (printed: string) => {
      const cleaned = printed.replace(/^file:\/\//, '');
      const root = this.#printedRoot;
      if (root !== undefined && (cleaned === root || cleaned.startsWith(`${root}/`))) {
        return this.#fs.relativize(path.join(this.#fs.root, cleaned.slice(root.length)));
      }
      return this.#fs.relativize(printed, run.cwd);
    };
    if (this.#junitPath !== undefined) {
      const bytes = await fs.readFile(this.#junitPath).catch(() => null);
      const decoded = bytes ? decodeText(bytes) : null;
      const suites = decoded && !decoded.binary ? parseJunit(decoded.text, relativize) : null;
      if (suites) return { format: 'junit', suites };
    }
    const tap = parseTap(run.stdout, relativize);
    if (tap) return { format: 'tap', suites: tap };
    return { format: 'none', suites: [] };
  }
}
