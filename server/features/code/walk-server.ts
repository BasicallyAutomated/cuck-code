/**
 * `node server/features/code/walk-server.ts`: the code module's real stack
 * (./real-stack.ts) kept running for the browser walk (tests/e2e/code-walk): the server on CODE_WALK_PORT (default
 * 47613) allowing the dev server's origin (CODE_WALK_WEB_ORIGIN), a real runner and sandbox, the sample project.
 * It writes the launch token and project as JSON to CODE_WALK_STATE (default .code-walk.json) once ready, and stops
 * everything on SIGTERM or SIGINT (Playwright's webServer stops it after the run). SIGUSR2 cuts the realtime
 * connections (the walk's terminal resume).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { hubOf } from '../realtime/module.ts';
import { startCodeStack } from './real-stack.ts';

const port = Number(process.env['CODE_WALK_PORT'] ?? '47613');
const origin = process.env['CODE_WALK_WEB_ORIGIN'] ?? 'http://127.0.0.1:47614';
const stack = await startCodeStack({ port, corsOrigins: [origin] });
const statePath = process.env['CODE_WALK_STATE'] ?? '.code-walk.json';
// A fresh tree has no test-results/ yet; without the folder the write throws and the stack's database is left behind.
mkdirSync(dirname(statePath), { recursive: true });
writeFileSync(
  statePath,
  JSON.stringify({ url: stack.url, token: stack.token, project: stack.project, pid: process.pid }),
);
// SIGUSR2 cuts every realtime connection, as a network would (the walk's terminal resume, A1.12).
process.on('SIGUSR2', () => {
  const dropped = hubOf(stack.server.built.services)?.dropAll() ?? 0;
  process.stdout.write(`code walk server: dropped ${String(dropped)} realtime connection(s)\n`);
});
process.stdout.write(`code walk server ready at ${stack.url}\n`);
let stopping = false;
const stop = () => {
  if (stopping) return;
  stopping = true;
  void stack.stop().then(() => process.exit(0));
};
process.once('SIGTERM', stop);
process.once('SIGINT', stop);
