/** The conformance suite against the in-memory host (the mock backend's sandbox and the CLI's `--mock`). */
import { memoryFactory } from './factories.ts';
import { defineConformanceSuite } from './suite.ts';

defineConformanceSuite('in-memory host', memoryFactory);
