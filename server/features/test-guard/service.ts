/**
 * Test protection's per-session record and its turn-end gate (round two, lane TESTS; A5.45; the rules are
 * packages/agent-runtime/src/guards/test-protect.ts). Everything that touches the world is a port (./host.ts):
 *
 *  - `turnBase`: the commit of the tree as it was when the turn STARTED, taken at the turn's first tool call (before
 *    any of them ran: a shell command included), and taken again at the next turn once this one ended cleanly. "An
 *    existing test" is one that was in that tree, so a person's uncommitted test is protected like a committed one, and
 *    a test the agent deleted with `rm` is still one when it writes it back.
 *  - `created`: the tests the session created itself (absent from its turn's base when first written), kept in the
 *    database, so the rule is the same after a restart.
 *  - `stopGate` (`tests`, switch `testProtect`): at the turn's end every protected file that differs from the turn's
 *    base is read in both versions and given to `protectedChanges`; anything it finds sends the turn back with what
 *    changed, the assertion flags (switch `assertionFlags`) and how to put it back. Bounded by the loop (three returns).
 *    A change every one of whose files a card still waiting for the person names is not sent back: the agent already
 *    asked, so the turn ends, saying which card it waits on (backlog test-protection-loop: it was sent back every turn
 *    until the person pressed the card). The base is kept, so a declined card's change is sent back at the next turn.
 */
import {
  classifyTask,
  comparablePath,
  isMixedRunnerFile,
  protectedChanges,
  protectedChangesMessage,
  protectedKind,
  type CreatedTests,
  type ProtectedFinding,
} from '@cuckcode/agent-runtime';
import { PASS, type QualitySwitches, type StopGatePort } from '@cuckcode/agent-runtime/quality';
import type { FollowedTest, TestGuardState, TestGuardStore } from './store.ts';

export interface TestGuardPorts {
  /** A commit of the session's tree as it is now (uncommitted and untracked files included), or null. */
  treeNow(sessionId: string): Promise<string | null>;
  /** `path`'s content in `commit`, or null when it is not there. */
  readAt(sessionId: string, commit: string, path: string): Promise<string | null>;
  /** `path`'s content in the session's tree now, or null when it is not there. */
  readNow(sessionId: string, path: string): Promise<string | null>;
  /** The paths that differ between `from` and `to` (two commits). */
  changedFiles(sessionId: string, from: string, to: string): Promise<readonly string[]>;
  /** The project runner's own test globs. */
  testGlobs(sessionId: string): Promise<readonly string[]>;
  now(): Date;
}

/** The mutants of the proof (./verify-test-guard.test.ts). */
export interface TestGuardBreaks {
  /** The turn's end compares nothing (only the pre-tool check runs: a shell edit goes through). */
  readonly turnEndOff?: boolean;
  /** "Existing" is what is on disk NOW (a test removed with `rm` and written back passes as new). */
  readonly existingIsNow?: boolean;
}

export interface TestGuard {
  readonly created: CreatedTests;
  /** The turn's starting tree (taken now when the turn has none yet), or null when none can be taken here. */
  turnBase(sessionId: string): Promise<string | null>;
  /** Whether `path` was in the turn's starting tree; null when there is none. */
  existedAtStart(sessionId: string, path: string): Promise<boolean | null>;
  /** Records tests declared to follow the person's asked-for change (a path declared again keeps the newest). */
  follow(sessionId: string, tests: readonly FollowedTest[]): Promise<void>;
  /** The session's declared tests, oldest first. */
  followed(sessionId: string): Promise<readonly FollowedTest[]>;
  /** The protected files the turn changed that no rule lets through, against its base. */
  turnEnd(input: {
    readonly sessionId: string;
    readonly task: string;
    readonly approved: ReadonlySet<string>;
    /** The tests declared to follow the person's asked-for change, while the project lets them; default: none. */
    readonly followed?: ReadonlySet<string>;
  }): Promise<{ readonly base: string | null; readonly findings: readonly ProtectedFinding[] }>;
  /** The turn ended cleanly: the next one takes a new base. */
  closeTurn(sessionId: string): Promise<void>;
}

const EMPTY: TestGuardState = { baseCommit: null, stale: true, own: [] };
/** At most this many changed files are read at a turn's end (the rest are named, unread). */
const MAX_COMPARED = 200;
/** At most this many declared tests are kept per session (the oldest go first). */
const MAX_FOLLOWED = 100;

export function createTestGuard(
  store: TestGuardStore,
  ports: TestGuardPorts,
  ownerUserId: string,
  options: {
    readonly breaks?: () => TestGuardBreaks;
    /** A record that could not be saved (logged by the host). */
    readonly onError?: (error: unknown, sessionId: string) => void;
  } = {},
): TestGuard {
  const breaks = options.breaks ?? ((): TestGuardBreaks => ({}));
  /** This wiring's view of each session's row (a wiring lives one turn): one read, then write-through. */
  const cache = new Map<string, TestGuardState>();
  const read = async (sessionId: string): Promise<TestGuardState> => {
    const known = cache.get(sessionId);
    if (known !== undefined) return known;
    const row = (await store.get(sessionId)) ?? EMPTY;
    cache.set(sessionId, row);
    return row;
  };
  /**
   * The declared tests as saved now: `declare_test_update` records them through another wiring (the tool's) while
   * this one's view of the row was read earlier, so they are always read from the store, never from the cache.
   */
  const savedFollows = async (sessionId: string): Promise<readonly FollowedTest[] | undefined> =>
    (await store.get(sessionId).catch(() => null))?.follows ?? cache.get(sessionId)?.follows;
  /** A state that cannot be saved still holds for this wiring (this turn): the check never fails on the record. */
  const write = async (sessionId: string, next: TestGuardState): Promise<void> => {
    const { follows: _cached, ...rest } = next;
    const follows = await savedFollows(sessionId);
    const state: TestGuardState = follows === undefined ? rest : { ...rest, follows };
    cache.set(sessionId, state);
    await store.put(sessionId, ownerUserId, state, ports.now()).catch((error: unknown) => {
      options.onError?.(error, sessionId);
    });
  };

  async function turnBase(sessionId: string): Promise<string | null> {
    const state = await read(sessionId);
    if (!state.stale && state.baseCommit !== null) return state.baseCommit;
    if (!state.stale && state.baseCommit === null) return null;
    const base = await ports.treeNow(sessionId).catch(() => null);
    await write(sessionId, { ...state, baseCommit: base, stale: false });
    return base;
  }

  return {
    created: {
      has: async (sessionId, path) => (await read(sessionId)).own.includes(path),
      async add(sessionId, path) {
        const state = await read(sessionId);
        if (!state.own.includes(path)) await write(sessionId, { ...state, own: [...state.own, path] });
      },
    },
    turnBase,
    async follow(sessionId, tests) {
      const state = await read(sessionId);
      const paths = new Set(tests.map((test) => test.path));
      const kept = ((await savedFollows(sessionId)) ?? []).filter((test) => !paths.has(test.path));
      const next: TestGuardState = { ...state, follows: [...kept, ...tests].slice(-MAX_FOLLOWED) };
      cache.set(sessionId, next);
      await store.put(sessionId, ownerUserId, next, ports.now());
    },
    followed: async (sessionId) => (await savedFollows(sessionId)) ?? [],
    async existedAtStart(sessionId, path) {
      if (breaks().existingIsNow) return (await ports.readNow(sessionId, path)) !== null;
      const base = await turnBase(sessionId);
      if (base === null) return null;
      return (await ports.readAt(sessionId, base, path)) !== null;
    },
    async turnEnd({ sessionId, task, approved, followed }) {
      const state = await read(sessionId);
      const base = state.stale ? null : state.baseCommit;
      if (base === null || breaks().turnEndOff) return { base, findings: [] };
      const now = await ports.treeNow(sessionId);
      if (now === null) return { base, findings: [] };
      const globs = await ports.testGlobs(sessionId).catch((): readonly string[] => []);
      const changed = (await ports.changedFiles(sessionId, base, now))
        .filter((path) => protectedKind(path, globs) !== null || isMixedRunnerFile(path))
        .slice(0, MAX_COMPARED);
      const changes = await Promise.all(
        changed.map(async (path) => ({
          path,
          before: await ports.readAt(sessionId, base, path),
          after: await ports.readAt(sessionId, now, path),
        })),
      );
      const findings = protectedChanges({
        changes,
        own: new Set(state.own),
        approved,
        testTask: classifyTask(task) === 'tests',
        testGlobs: globs,
        ...(followed === undefined ? {} : { followed }),
      });
      return { base, findings };
    },
    async closeTurn(sessionId) {
      const state = await read(sessionId);
      if (!state.stale) await write(sessionId, { ...state, stale: true });
    },
  };
}

/** A `propose_test_change` card still waiting for the person, and the files it names. */
export interface WaitingCard {
  readonly id: string;
  readonly paths: readonly string[];
}

/**
 * The turn-end gate (`tests`, switch `testProtect`): a turn does not end with an existing test, runner config or the
 * spec changed behind the edit seam's back. `switches` gives the turn's switches (the flag lines need
 * `assertionFlags`); `approved` the paths a person's card opened; `pending` the cards still waiting for the person
 * (a change they cover ends the turn as waiting on them, once, instead of being sent back); `followed` the tests
 * declared to follow the person's asked-for change while the project lets them (../test-guard/follow.ts).
 */
export function testsStopGate(
  guard: () => TestGuard,
  approved: (sessionId: string) => Promise<ReadonlySet<string>>,
  switches: (input: { readonly projectId: string; readonly id: string }) => Promise<QualitySwitches>,
  pending: (sessionId: string) => Promise<readonly WaitingCard[]> = () => Promise.resolve([]),
  followed: (session: { readonly id: string; readonly projectId: string }) => Promise<ReadonlySet<string>> = () =>
    Promise.resolve(new Set()),
): StopGatePort {
  return {
    id: 'tests',
    switch: 'testProtect',
    async atStop(input) {
      const sessionId = input.session.id;
      // A plan-mode turn cannot write files: a protected change seen now is another chat's (the shared tree moved since
      // this chat's kept base). Never send the plan back over it; renew the base so the next turn is not blamed either.
      if (input.session.mode === 'plan') {
        await guard().closeTurn(sessionId);
        return PASS;
      }
      const turnEnd = await guard().turnEnd({
        sessionId,
        task: input.task,
        approved: await approved(sessionId),
        followed: await followed(input.session).catch((): ReadonlySet<string> => new Set()),
      });
      const on = await switches(input.session);
      // With the acceptance list on, the spec files are HORIZON's: the server writes them (mark_passing, an accepted
      // card) and its session-end gate puts back any other change (server/features/sessions/session-end.ts), so this
      // gate would send back the server's own evidence write. With it off nothing may change them, and this gate does.
      const findings = on.acceptanceList
        ? turnEnd.findings.filter((finding) => finding.kind !== 'spec')
        : turnEnd.findings;
      const { base } = turnEnd;
      if (findings.length === 0) {
        await guard().closeTurn(sessionId);
        return PASS;
      }
      const waiting = await pending(sessionId).catch((): readonly WaitingCard[] => []);
      const cardOf = (path: string): WaitingCard | undefined =>
        waiting.find((card) => card.paths.includes(comparablePath(path)));
      const unasked = findings.filter((finding) => cardOf(finding.path) === undefined);
      if (unasked.length === 0) {
        // Already asked: the turn ends waiting on the person (no return), and keeps its base for their answer.
        const ids = [...new Set(findings.map((finding) => cardOf(finding.path)?.id ?? ''))];
        return {
          verdict: 'halt',
          check: `tests: waiting on the person's test-change card ${ids.join(', ')} for ${findings
            .map((finding) => finding.path)
            .join(', ')}`.slice(0, 200),
        };
      }
      const flagged = on.assertionFlags;
      const shown = flagged ? unasked : unasked.map((finding) => ({ ...finding, flags: [] }));
      return {
        verdict: 'return',
        check: `tests: ${String(unasked.length)} protected file(s) changed (${unasked
          .map((finding) => finding.path)
          .join(', ')})`.slice(0, 200),
        message: protectedChangesMessage(shown, base),
      };
    },
  };
}
