/**
 * Stages the native suite's fixtures into the E2E build's frontend, so the app serves them from its own
 * origin like any bundled asset. src-tauri/tauri.e2e.conf.json runs it right after `pnpm build:e2e`:
 *
 *   node tests/native/fixtures/stage.ts dist/tauri-e2e
 *
 * Release builds never run it (their beforeBuildCommand is tauri.conf.json's), and
 * docker/lib/assert-no-webdriver.sh fails a release frontend that contains a fixture.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Script } from 'node:vm';
import { CSP_PROBE_PATH, E2E_FIXTURE_MARKER, cspProbeWorker } from './csp-probe.ts';

/** A classic worker script that runs `body` (a self-contained function), with the release-gate marker. */
export function workerScript(body: () => void): string {
  return `// ${E2E_FIXTURE_MARKER}: E2E builds only (tests/native/fixtures).\n(${body.toString()})();\n`;
}

export function stageFixtures(frontendDist: string): string[] {
  const source = workerScript(cspProbeWorker);
  // Compiles, never runs: a serialization that is not valid JavaScript fails the build, not the spec.
  new Script(source, { filename: CSP_PROBE_PATH });
  const target = path.join(frontendDist, ...CSP_PROBE_PATH.split('/').filter(Boolean));
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, source);
  return [target];
}

if (import.meta.main) {
  const frontendDist = process.argv[2];
  if (frontendDist === undefined || frontendDist === '') {
    throw new Error('usage: node tests/native/fixtures/stage.ts <frontendDist of the E2E build>');
  }
  for (const file of stageFixtures(frontendDist)) process.stdout.write(`staged ${file}\n`);
}
