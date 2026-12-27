/**
 * One launcher of the proof (../one-engine.test.ts): `serve` or `mcp`, exactly as `cuck serve` / `cuck mcp` run
 * (`serveMain` / `mcpMain`) on LOCAL_MODULES, with, when ONE_ENGINE_MUTANT names one, a mutant's seam. It reports the engine it got on stderr as one line, `ENGINE {"role","pid","port","token"}`, the
 * token as a hash (the token itself is never printed).
 *
 *   node one-engine-launcher.ts serve|mcp
 */
import { createHash } from 'node:crypto';
import { mcpMain } from '../../src/engine/mcp.ts';
import { serveMain } from '../../src/engine/serve.ts';
import type { AppFolderSeams } from '../../src/engine/open.ts';
import type { MainIo } from '../../src/main.ts';

const mutant = process.env['ONE_ENGINE_MUTANT'] ?? '';
const seams: AppFolderSeams =
  mutant === 'noLock'
    ? { noLock: true }
    : mutant === 'worldReadable'
      ? { attachMode: 0o644 }
      : mutant === 'anyVersion'
        ? { anyVersion: true }
        : {};
const stop = new AbortController();
process.once('SIGINT', () => {
  stop.abort();
});
const io: MainIo = {
  env: process.env,
  cwd: process.cwd(),
  stdin: process.stdin,
  stdout: process.stdout,
  stderr: process.stderr,
  signal: stop.signal,
};
const deps = {
  seams,
  onOpen: (engine: { role: string; attach: { pid: number; port: number; token: string } }) => {
    const token = createHash('sha256').update(engine.attach.token).digest('hex').slice(0, 16);
    process.stderr.write(
      `ENGINE ${JSON.stringify({ role: engine.role, pid: engine.attach.pid, port: engine.attach.port, token })}\n`,
    );
  },
};
const command = process.argv[2];
// Windows has no signal a process can catch (child.kill() ends it outright, so it never gives the folder back): there
// the proof stops a `serve` launcher the way Ctrl+C in a console stops `cuck serve`, through this line on stdin.
if (process.platform === 'win32' && command === 'serve') {
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk: string) => {
    if (!chunk.includes('stop')) return;
    process.stdin.destroy();
    stop.abort();
  });
}
process.exitCode = command === 'mcp' ? await mcpMain([], io, deps) : await serveMain([], io, deps);
// A launcher that attached (or stopped) is done: stop reading stdin, or the open pipe keeps it running on Windows.
process.stdin.destroy();
