/** Hermetic test runs (A3.29): docs/architecture/hermetic-runs.md. */
export { describeBreach, fold, fromProxy, fromTrap, parseLine, readLog } from './breaches.ts';
export { HERMETIC_COPY, type HermeticLocale } from './copy.ts';
export {
  hermeticEnv,
  INHERITED,
  runLayout,
  STRIPPED_EXAMPLES,
  withProxy,
  type EnvInputs,
  type RunLayout,
} from './env.ts';
export { bwrapArgs, namespaceTool, type NamespacePlan } from './isolation.ts';
export { OPENER_NAMES, openerTarget } from './openers.ts';
export {
  INNER,
  PRELOAD,
  realHomeOf,
  startHermeticRun,
  type HermeticDeps,
  type HermeticReport,
  type HermeticRun,
} from './run.ts';
export { writeShims } from './shims.ts';
export {
  CONTROL,
  type Breach,
  type BreachKind,
  type BreachSource,
  type HermeticSpec,
  type Isolation,
} from './types.ts';
