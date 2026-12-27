/**
 * Test protection's record for one person on this app (round two, lane TESTS; A5.45): the record (./service.ts) over
 * the database store when this module runs (else in memory, per process) and the real world (./host.ts). The lane's
 * wiring (server/features/quality/lanes/tests.ts) makes one per turn and shares it between the pre-tool check and the
 * `tests` stop gate.
 */
import type { Principal } from '../../core/auth/principal.ts';
import type { AppServices } from '../../core/module.ts';
import { modulesRun } from '../../core/running-modules.ts';
import { scopeOf } from '../tests-first/ports.ts';
import { sessionTestGuardPorts } from './host.ts';
import { testGuardBreaks } from './seams.ts';
import { createTestGuard, type TestGuard } from './service.ts';
import { dbTestGuardStore, memoryTestGuardStore } from './store.ts';

/** A build without this module keeps the record in memory (per process: a restart forgets which tests were whose). */
const MEMORY = memoryTestGuardStore();

export interface TestGuardWiring extends TestGuard {
  /** The project runner's own test globs (its root config), read once per wiring. */
  testGlobs(sessionId: string): Promise<readonly string[]>;
}

export function testGuardFor(services: AppServices, principal: Principal): TestGuardWiring {
  const ports = sessionTestGuardPorts(services, principal);
  const store = modulesRun(services, ['test-guard']) ? dbTestGuardStore(services, scopeOf(principal)) : MEMORY;
  const guard = createTestGuard(store, ports, principal.userId, {
    breaks: testGuardBreaks,
    onError: (error, sessionId) => {
      services.log.warn({ err: error, sessionId }, 'test protection: the session’s record was not saved');
    },
  });
  return { ...guard, testGlobs: (sessionId) => ports.testGlobs(sessionId).catch((): readonly string[] => []) };
}
