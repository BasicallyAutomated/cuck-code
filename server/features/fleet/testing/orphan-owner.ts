/**
 * The owning session in the A3.27 proof (../orphans.real.test.ts): a real process that starts two jobs and beats its
 * lease, until the proof kills it with SIGKILL mid-run.
 *   - a RESULT job (a build that prints its answer after a while): `stored` mode runs it through the tool host's
 *     stored log (packages/tool-host/src/node/stored-log.ts), `pipe` mode the old way, its output piped to this
 *     process and kept in memory;
 *   - a DEV SERVER (an HTTP server that only serves its owner).
 * It prints one JSON line with what it started, then `beat` every 100 ms.
 *
 *   node orphan-owner.ts <stored|pipe> <logDir> <port>
 */
import { spawn } from 'node:child_process';
import { spawnStored } from '../../../../packages/tool-host/src/node/stored-log.ts';

const [mode = 'stored', logDir = '.', portText = '0'] = process.argv.slice(2);
const RESULT_COMMAND = 'sleep 1.5; echo "result: 42"';

let resultPid: number;
let logPath: string | null = null;
const piped: string[] = [];
if (mode === 'stored') {
  const started = spawnStored({
    command: RESULT_COMMAND,
    cwd: logDir,
    env: { PATH: process.env['PATH'] ?? '' },
    dir: logDir,
    id: 'result-job',
  });
  resultPid = started.pid;
  logPath = started.logPath;
} else {
  const child = spawn('/bin/sh', ['-c', RESULT_COMMAND], { stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', (chunk: Buffer) => piped.push(chunk.toString()));
  resultPid = child.pid ?? -1;
}

const server = spawn(
  process.execPath,
  ['-e', `require('node:http').createServer((_q, r) => r.end('dev server')).listen(${portText}, '127.0.0.1')`],
  { detached: true, stdio: 'ignore' },
);

process.stdout.write(`${JSON.stringify({ resultPid, devPid: server.pid ?? -1, logPath })}\n`);
setInterval(() => process.stdout.write('beat\n'), 100);
