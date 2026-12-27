/**
 * The check budget (A2b.16): every extra AI check is a switch with its measured cost, under presets Full, Balanced and
 * Conservative per project, session and workflow; a planner picks each task's checks by risk and says why; checks
 * that never catch anything are suggested off; required checks are never skipped. Pure; the host is
 * server/features/check-budget. docs/architecture/check-budget.md.
 */
export * from './kinds.ts';
export * from './quality-check.ts';
// Round two's hygiene checks (lane HYGIENE, A5.49): the turn's diff, the diff cap, copied code, property tests.
export * from './diff-lines.ts';
export { DIFF_CAP_LINES, areaOf, diffSizeAnswer, diffSizeVerdict, type DiffSizeVerdict } from './kind-diff-size.ts';
export * from './duplication.ts';
export { hostCorpus } from './kind-duplication.ts';
export * from './property-tests.ts';
export * from './presets.ts';
export * from './risk.ts';
export * from './planner.ts';
export * from './spend.ts';
export * from './suggest.ts';
export * from './ports.ts';
export * from './classifier.ts';
export * from './tool.ts';
export { REPRO_FIRST_RECORDS, reproAnswer, type ReproRecordsPort } from './kind-repro.ts';
