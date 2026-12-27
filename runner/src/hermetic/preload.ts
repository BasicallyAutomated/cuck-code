/**
 * The in-process guard of a hermetic run (A3.29), loaded into every Node process of the run through NODE_OPTIONS
 * (`--import`, ./env.ts). Outside a hermetic run (no control variables) it installs nothing. Inside one it guards
 * files (./guard/fs.ts), the network (./guard/net.ts) and spawns (./guard/spawn.ts), and names the running test:
 * vitest's from its worker state, node:test's through a hook on every test (its child processes carry
 * NODE_TEST_CONTEXT), anything else by the process's own test file.
 */
import { syncBuiltinESMExports } from 'node:module';
import { guardFiles } from './guard/fs.ts';
import { guardNetwork } from './guard/net.ts';
import { guardSpawns } from './guard/spawn.ts';
import { makeRecorder, readConfig } from './guard/state.ts';
import { CONTROL } from './types.ts';

const config = readConfig(process.env);
if (config !== null) {
  const record = makeRecorder(config);
  guardFiles(config, record);
  guardNetwork(config, record);
  guardSpawns(record);
  syncBuiltinESMExports();
  if (process.env['NODE_TEST_CONTEXT'] !== undefined) {
    const nodeTest = await import('node:test');
    process.env[CONTROL.file] = process.argv[1] ?? '';
    nodeTest.beforeEach((context) => {
      process.env[CONTROL.test] = context.fullName;
    });
    nodeTest.afterEach(() => {
      process.env[CONTROL.test] = '';
    });
  }
}
