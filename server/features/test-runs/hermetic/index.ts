/** Background tests that never touch the machine (A3.29): docs/architecture/hermetic-runs.md. */
export { hermeticExecutor, type HermeticExecutorOptions } from './executor.ts';
export { breachSuite, withBreaches } from './report.ts';
