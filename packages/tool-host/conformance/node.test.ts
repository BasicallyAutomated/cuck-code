/**
 * The conformance suite against the Node host, in process and behind the wire. On Windows the host's commands run
 * in cmd.exe, so the cases whose command is POSIX shell are skipped there by name (`posixShell: false`); every other
 * case runs, and ../test/node-commands.test.ts checks the command behaviour with commands both shells read the same.
 */
import { nodeFactory, nodeWireFactory } from './factories.ts';
import { defineConformanceSuite } from './suite.ts';

const posixShell = process.platform !== 'win32';

defineConformanceSuite('node host', nodeFactory, { posixShell });
defineConformanceSuite('node host over the wire', nodeWireFactory, { inProcess: false, posixShell });
