/**
 * Property tests asked for on pure logic (lane HYGIENE, A5.49; switch `propertyTests`): at a turn's end that added
 * real code to a PURE file (no I/O, no clock, no randomness, no environment: a parser, a calculation, a
 * transformation) without adding a property test, the agent is asked once to add one, stating what must hold for
 * every input (fast-check in TypeScript, Hypothesis in Python). Property tests found real bugs the example tests had
 * missed in NumPy, SciPy and Pandas (the program's § 1, rank 15).
 *
 * It asks at most ONCE a turn: a second end of the same turn passes, so an agent that says why a property test does
 * not fit is not sent round again. Reads through the tool host; with none, or no repository, it passes.
 */
import type { StopGatePort } from '../quality/ports.ts';
import { PASS } from '../quality/ports.ts';
import { readTurnDiff } from './diff-lines.ts';
import { isCodePath, isSignificant, normaliseLine } from './duplication.ts';
import { changedTheTree } from './turn-changed.ts';

/** Added significant lines a file needs before it counts as new logic. */
export const PROPERTY_MIN_LINES = 5;

const PURE_LANGUAGE = /\.([cm]?[jt]sx?|py)$/;
const TEST_FILE = /(^|\/)(__tests__|tests?)\/|\.(test|spec)\.[cm]?[jt]sx?$|(^|\/)test_[^/]+\.py$|_test\.py$/;

/** What makes a file not pure: I/O, processes, the network, the clock, randomness, the environment, the DOM. */
const IMPURE: readonly RegExp[] = [
  /\bfrom\s+['"](node:)?(fs|fs\/promises|child_process|http|https|net|dgram|os|worker_threads|cluster|readline)['"]/,
  /\brequire\(\s*['"](node:)?(fs|child_process|http|https|net|os)['"]\s*\)/,
  /\bfetch\s*\(|\bXMLHttpRequest\b|\bWebSocket\b/,
  /\bprocess\.(env|argv|exit|stdout|stderr|cwd)\b/,
  /\bDate\.now\s*\(|\bnew Date\s*\(\s*\)|\bperformance\.now\s*\(/,
  /\bMath\.random\s*\(|\bcrypto\.(randomUUID|getRandomValues)\b/,
  /\bawait\b|\basync\s+(function|def)\b|\bsetTimeout\s*\(|\bsetInterval\s*\(/,
  /\b(document|window|localStorage|sessionStorage)\./,
  /\bconsole\.(log|error|warn|info)\s*\(/,
  /\buse(State|Effect|Ref|Context|Reducer|Memo|Callback)\s*\(/,
  /^\s*(import|from)\s+(os|sys|subprocess|socket|requests|httpx|urllib|shutil|pathlib|random|time|asyncio)\b/m,
  /\bopen\s*\(|\bdatetime\.(now|today)\s*\(/,
];

/** Something the file offers others: an exported function (TS/JS) or a public top-level function (Python). */
const OFFERS =
  /^\s*export\s+(default\s+)?(function\b|const\s+[A-Za-z_$][\w$]*\s*(:[^=]+)?=\s*(\(|[A-Za-z_$][\w$]*\s*=>))|^def\s+[A-Za-z][\w]*\s*\(/m;

/** Pure logic a property test fits: a code file that offers functions and touches nothing outside itself. */
export function isPureLogic(path: string, text: string): boolean {
  if (!PURE_LANGUAGE.test(path) || !isCodePath(path) || /\.(jsx|tsx)$/.test(path)) return false;
  return OFFERS.test(text) && !IMPURE.some((pattern) => pattern.test(text));
}

/** A test file that holds a property test (fast-check, Hypothesis, proptest, quickcheck). */
export const hasPropertyTest = (text: string): boolean =>
  /['"]fast-check['"]|\bfc\.(assert|property|asyncProperty)\s*\(|\bfrom\s+hypothesis\b|^\s*@given\s*\(|\bproptest!|\bquickcheck\b/m.test(
    text,
  );

/** The stop gate (wired by the server's HYGIENE lane, server/features/quality/lanes/hygiene.ts). */
export function propertyTestsGate(): StopGatePort {
  const asked = new Set<string>();
  return {
    id: 'property-tests',
    switch: 'propertyTests',
    async atStop(input) {
      const host = input.ports.toolHost;
      if (host === null || asked.has(input.turnId) || !changedTheTree(input)) return PASS;
      const read = async (path: string): Promise<string | null> => {
        const answer = await host.call({ tool: 'fs.read', input: { path } }, { signal: input.signal });
        return answer.ok && !answer.output.binary ? answer.output.content : null;
      };
      // The turn's own change, whatever wrote it (an edit tool or a shell command): ./diff-lines.ts.
      const diff = await readTurnDiff(
        input.ports,
        {
          sessionId: input.session.id,
          turnId: input.turnId,
          input: input.task,
          changedPaths: input.changedPaths,
        },
        input.signal,
      ).catch(() => null);
      if (diff === null) return PASS;
      const live = diff.files.filter((file) => !file.binary && file.status !== 'deleted' && !file.generated);
      for (const file of live.filter((each) => TEST_FILE.test(each.path)))
        if (hasPropertyTest((await read(file.path).catch(() => null)) ?? '')) return PASS;
      const pure: string[] = [];
      for (const file of live) {
        const written = file.added.filter((line) => isSignificant(normaliseLine(line.text, file.path))).length;
        if (written < PROPERTY_MIN_LINES) continue;
        const text = await read(file.path).catch(() => null);
        if (text !== null && isPureLogic(file.path, text)) pure.push(file.path);
      }
      if (pure.length === 0) return PASS;
      asked.add(input.turnId);
      return {
        verdict: 'return',
        check: `property tests: ${pure.join(', ')}`,
        message: [
          `This change adds pure logic without a property test: ${pure.join(', ')}.`,
          'Add a property test beside the examples: state what must hold for EVERY input (a round trip, an order, a bound, an invariant) and let the library generate the inputs (fast-check in TypeScript, Hypothesis in Python). If a property test does not fit this code, say why in one line.',
        ].join('\n'),
      };
    },
  };
}
