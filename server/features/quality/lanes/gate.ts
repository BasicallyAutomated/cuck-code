/**
 * Lane GATE's wiring (A5.44; docs/architecture/quality-gate.md): the syntax gate with the server's parsers added to the
 * runtime's own (TypeScript, JSON): Python, parsed by the machine's `python3` (`ast.parse`, syntax only). The done
 * gate is the runtime's (its body asks the harness verifier this server marks with its close gate:
 * ../../sessions/session-verifier.ts, with the implicit definition of done, ../../done-definitions/default.ts).
 *
 * Python runs on THIS machine, never in a session's sandbox: it reads the text on stdin and answers one JSON line, in
 * at most `PYTHON_TIMEOUT_MS`. No Python here (or a timeout) is "cannot tell", so the edit goes through.
 *
 * The NEWEST interpreter on the machine judges (python3.14 down to python3.10, then python3): a machine's default
 * python3 is often older than the project's (buildbox's is 3.9, which cannot parse `match`). An interpreter older than
 * 3.12 that refuses text using newer syntax (`match`, `except*`, `type X = …`, `def f[T]`, nested f-strings) is
 * "cannot tell", never a refusal; every refusal names the version that judged it.
 */
import { spawn } from 'node:child_process';
import {
  BUILT_IN_PARSERS,
  createSyntaxGate,
  type SyntaxAnswer,
  type SyntaxParser,
} from '../../../../packages/agent-runtime/src/tools/files/syntax-gate.ts';
import type { QualityLane } from './types.ts';

export const PYTHON_TIMEOUT_MS = 5_000;

const PARSE_PY = [
  'import ast, json, sys',
  'version = "%d.%d" % sys.version_info[:2]',
  'source = sys.stdin.buffer.read().decode("utf-8", "replace")',
  'try:',
  '    ast.parse(source)',
  '    print(json.dumps({"version": version}))',
  'except SyntaxError as error:',
  '    print(json.dumps({"version": version, "line": error.lineno or 1, "column": error.offset or 1, "message": error.msg}))',
].join('\n');

/** The interpreters tried, newest first (Windows names its launcher `py`). */
const PYTHONS =
  process.platform === 'win32'
    ? [['py', '-3'], ['python']]
    : [['python3.14'], ['python3.13'], ['python3.12'], ['python3.11'], ['python3.10'], ['python3']];

/** Syntax newer than Python 3.12's grammar's oldest users: an older interpreter cannot judge text that has it. */
const NEWER_SYNTAX = [
  /^\s*match\s+.+:\s*(?:#.*)?$/m,
  /^\s*case\s+.+:\s*(?:#.*)?$/m,
  /\bexcept\s*\*/,
  /^\s*type\s+[A-Za-z_]\w*(?:\[[^\]]*\])?\s*=/m,
  /^\s*(?:async\s+)?def\s+\w+\s*\[/m,
  /^\s*class\s+\w+\s*\[/m,
  /f(['"]).*\{[^}]*\1/,
];
const NEWEST_JUDGE = [3, 12] as const;

const olderThan = (version: string, [major, minor]: readonly [number, number]): boolean => {
  const [a, b] = version.split('.').map(Number);
  return (a ?? 0) < major || ((a ?? 0) === major && (b ?? 0) < minor);
};

function runPython(command: readonly string[], text: string, signal: AbortSignal): Promise<SyntaxAnswer> {
  return new Promise((resolve) => {
    let out = '';
    let settled = false;
    const [program = 'python3', ...args] = command;
    const child = spawn(program, [...args, '-c', PARSE_PY], { stdio: ['pipe', 'pipe', 'ignore'], signal });
    const timer = setTimeout(() => {
      child.kill();
      settle('unavailable');
    }, PYTHON_TIMEOUT_MS);
    function settle(answer: SyntaxAnswer): void {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(answer);
    }
    child.on('error', () => {
      settle('unavailable');
    });
    child.stdout.on('data', (chunk: Buffer) => {
      out += chunk.toString('utf8');
    });
    child.on('close', (code) => {
      if (code !== 0) {
        settle('unavailable');
        return;
      }
      try {
        const answer = JSON.parse(out.trim()) as { version?: string; line?: number; column?: number; message?: string };
        const version = answer.version ?? '?';
        if (answer.message === undefined) {
          settle(null);
          return;
        }
        // An older interpreter cannot judge newer syntax: "cannot tell", never a refusal.
        if (olderThan(version, NEWEST_JUDGE) && NEWER_SYNTAX.some((pattern) => pattern.test(text))) {
          settle('unavailable');
          return;
        }
        settle({
          line: answer.line ?? 1,
          column: answer.column ?? 1,
          message: `${answer.message} (judged by Python ${version})`,
        });
      } catch {
        settle('unavailable');
      }
    });
    child.stdin.on('error', () => undefined);
    child.stdin.end(text);
  });
}

/** The first interpreter that answered (newest first), remembered for the process. */
let found: readonly string[] | null = null;

/** Python, through the machine's newest interpreter (`.py`, `.pyi`). */
export const pythonParser: SyntaxParser = {
  language: 'Python',
  handles: (path) => /\.pyi?$/i.test(path),
  async parse(_path, text, signal) {
    if (found !== null) return runPython(found, text, signal);
    for (const command of PYTHONS) {
      const answer = await runPython(command, '', signal);
      if (answer === 'unavailable') continue;
      found = command;
      return runPython(command, text, signal);
    }
    return 'unavailable';
  },
};

const gate = createSyntaxGate({ parsers: [...BUILT_IN_PARSERS, pythonParser] });

export const gateQuality: QualityLane = () => ({ syntaxGate: gate });
