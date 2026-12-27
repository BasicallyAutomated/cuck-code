/** `@cuckcode/agent-runtime/hooks` (A5.2): the hook runner (sandbox only), matchers, and the loop's hook stages. */
export { matcherProblem, matchesTool } from './matcher.ts';
export {
  createHookPort,
  createHookRunner,
  hookStdin,
  hooksWatching,
  readVerdict,
  type HookOutcome,
  type HookProcesses,
  type HookRunnerOptions,
  type HookRunRecord,
  type HookSandbox,
} from './runner.ts';
export { hookedRunTool, MAX_STOP_BLOCKS, promptStage, stopStage, type PromptStage } from './stage.ts';
export {
  acceptsDecision,
  HOOK_DECISIONS,
  HOOK_EVENTS,
  mergeVerdicts,
  type HookEvent,
  type HookInput,
  type HookPort,
  type HookSpec,
  type HookVerdict,
} from '../contract/hooks.ts';
