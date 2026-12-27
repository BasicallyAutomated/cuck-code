/**
 * Test protection's port (lane TESTS; A5.45): ../../guards/test-protect.ts with no host state. Existing tests and the
 * spec are read-only while implementing, judged by the session's tool host (`fs.stat`, `git.status`); with no approval
 * store here, a test task (`classifyTask`) is the only way to change an existing test. A host with a person's cards
 * gives its own (server/features/quality/lanes/tests.ts). Asked only while the `testProtect` switch is on.
 */
import { createTestProtect } from '../../guards/test-protect.ts';
import type { TestProtectPort } from '../ports.ts';

export const testProtect: TestProtectPort = createTestProtect();
