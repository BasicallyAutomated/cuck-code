/**
 * Lane HYGIENE's wiring (A5.49; docs/architecture/quality-hygiene.md). The diff-size and duplication checks need
 * nothing from the server: their bodies (runtime checks/kind-diff-size.ts, checks/kind-duplication.ts) read the
 * turn's tree through its tool host, and the runtime's bundle already asks them as stop gates under `diffCap` and
 * `duplication`. This lane adds one stop gate of its own, property tests asked for on pure logic (`propertyTests`,
 * runtime checks/property-tests.ts). The runner-output and mutation-feedback ports are ./hygiene-ports.ts.
 */
import { propertyTestsGate } from '@cuckcode/agent-runtime/checks';
import type { QualityLane } from './types.ts';

export const hygieneQuality: QualityLane = () => ({ stopGates: [propertyTestsGate()] });
