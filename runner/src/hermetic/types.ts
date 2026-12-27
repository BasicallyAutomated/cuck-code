/**
 * Hermetic test runs (A3.29): the shapes shared by the launcher, the in-process guard and the report. A test run never
 * touches the machine it runs on: no browser or app opens, nothing is written outside the run's folder, the real home
 * and its credentials are unreadable, and the network reaches only the hosts the run declares (docs/architecture/
 * hermetic-runs.md). Anything that tries is a BREACH: recorded with the test that did it, refused where it can be,
 * and reported as a failed check.
 */

/** What a breach tried. */
export type BreachKind =
  /** Started a browser or a desktop app (xdg-open, open, start, rundll32 url.dll, a browser binary). */
  | 'browser'
  /** Wrote into the real home directory. */
  | 'home-write'
  /** Read the real home directory (its dotfiles hold the person's credentials). */
  | 'home-read'
  /** Wrote outside the run's folder, somewhere other than the home directory. */
  | 'write'
  /** Reached a host the run did not declare. */
  | 'network'
  /** Opened a local socket outside the run (an SSH agent, Docker, a desktop bus). */
  | 'socket';

/** Who noticed: the guard inside a Node process, a PATH shim, the egress proxy, or the trap over the home. */
export type BreachSource = 'process' | 'shim' | 'proxy' | 'trap';

export interface Breach {
  readonly kind: BreachKind;
  /** The path, host:port, or command line (capped; never a header or a body). */
  readonly target: string;
  /** The test running when it happened ("suite › case"), or null when no test could be named. */
  readonly test: string | null;
  /** The test file, when known. */
  readonly file: string | null;
  readonly source: BreachSource;
}

/** How strongly a run is held: a namespace (no route out, the home hidden) or the environment and guards only. */
export type Isolation = 'namespace' | 'env';

/** What a run declares; everything else is refused. */
export interface HermeticSpec {
  /** Where the command runs (the snapshot or worktree): writable. */
  readonly cwd: string;
  /** The run's own folder (home, temp, shims, the breach log): created fresh, writable, removed after. */
  readonly runDir: string;
  /**
   * Hosts the run may reach, in the egress policy's grammar (`api.example.com`, `*.example.com`, `:port`). Default:
   * none. Loopback inside the run is always reachable (a declared-host stub listens there).
   */
  readonly hosts: readonly string[];
  /** The real home to protect (default: the account's, from the password database, never `HOME`). */
  readonly realHome?: string;
  /** More folders the run may write (a repository's git directory). */
  readonly writable?: readonly string[];
  /** More folders under the real home the run may read (a tool cache such as corepack's). */
  readonly readable?: readonly string[];
  /** Variables the run passes on purpose (never a credential: the caller decides). */
  readonly env?: Readonly<Record<string, string>>;
  /** `auto` (default): a namespace when this machine can make one, else the environment and guards. */
  readonly isolation?: 'auto' | Isolation;
  /** The breach messages' language. */
  readonly locale?: 'en' | 'es' | 'pt';
}

/** The variables the launcher hands the in-process guard (./preload.ts) and the shims (./shims.ts). */
export const CONTROL = {
  log: 'HERMETIC_BREACH_LOG',
  roots: 'HERMETIC_ROOTS',
  readable: 'HERMETIC_READABLE',
  home: 'HERMETIC_REAL_HOME',
  hosts: 'HERMETIC_HOSTS',
  proxy: 'HERMETIC_PROXY',
  test: 'HERMETIC_TEST',
  file: 'HERMETIC_TEST_FILE',
  preload: 'HERMETIC_PRELOAD',
} as const;

export const CONTROL_NAMES: readonly string[] = Object.values(CONTROL);
