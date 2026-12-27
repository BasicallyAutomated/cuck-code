/**
 * The recording openers (A3.29): one small script per opener name (./openers.ts), first on the run's PATH and named by
 * BROWSER. Run, a shim opens nothing: it appends one line to the run's breach log naming itself, its arguments and
 * the test running (HERMETIC_TEST, set by the guard), and exits 0 so the caller carries on as if a browser opened.
 * The line is tab-separated (a POSIX shell has no JSON encoder); ./breaches.ts reads both forms.
 */
import { chmod, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { OPENER_NAMES } from './openers.ts';
import { CONTROL } from './types.ts';

const posix = (name: string, logVar: string): string =>
  [
    '#!/bin/sh',
    `# A hermetic run's stand-in for ${name}: records the attempt, opens nothing.`,
    `log="\${${logVar}:-/dev/null}"`,
    `args=$(printf '%s ' "$@" | tr '\\t\\r\\n' '   ' | cut -c1-300)`,
    `printf 'shim\\tbrowser\\t%s\\t%s\\t%s %s\\n' "\${${CONTROL.test}:-}" "\${${CONTROL.file}:-}" '${name}' "$args" >> "$log"`,
    'exit 0',
    '',
  ].join('\n');

const windows = (name: string, logVar: string): string =>
  [
    '@echo off',
    `rem A hermetic run's stand-in for ${name}: records the attempt, opens nothing.`,
    `if "%${logVar}%"=="" exit /b 0`,
    `>>"%${logVar}%" echo shim	browser	%${CONTROL.test}%	%${CONTROL.file}%	${name} %*`,
    'exit /b 0',
    '',
  ].join('\r\n');

/**
 * Writes every shim into `dir` (POSIX scripts, plus `.cmd` twins for a Windows shell). `logVar` names the variable
 * holding the log (the run's breach log; the fake opener tests use passes its own, so an expected open is the
 * fake's, never a breach).
 */
export async function writeShims(dir: string, logVar: string = CONTROL.log): Promise<void> {
  await mkdir(dir, { recursive: true });
  for (const name of OPENER_NAMES) {
    const file = path.join(dir, name);
    await writeFile(file, posix(name, logVar), 'utf8');
    await chmod(file, 0o755);
    await writeFile(path.join(dir, `${name}.cmd`), windows(name, logVar), 'utf8');
  }
}
