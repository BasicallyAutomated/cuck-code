/**
 * The analysis (A2d.6; DESIGN.md § Legacy project import, step 5, and § Project initialization: "Import's analysis
 * steps are `/init`'s, so there is one implementation"). Two halves:
 *
 *  1. `/init`'s own plan (`planInit`, @cuckcode/agent-runtime/init) over the project after the secret scan: the repo
 *     map, the brief, the module map, the glossary, the commands PROVEN by running them in the project's sandbox, the
 *     instructions file (only when there is none) and the guards. No model.
 *  2. The subagents (./roles.ts), each a real subagent of a crew (@cuckcode/agent-runtime/subagents): plan mode, the
 *     two read tools over the redacted source (./source.ts), its own step and wall-time budget and its SHARE of the
 *     analysis budget. A share is never more than what is left of the budget once every share before it is counted
 *     in full, so the subagents together can never be given more than the analysis budget; the crew stops one at
 *     its next model call when its share is spent.
 *
 * The subagents' model is the server's billed port for the importer (./model.ts, feature `import`), and every call
 * honours the project's blocks and its organisation's AI policy through `blocked` (A2d.3: the blocks were chosen on
 * the form and saved before the job fetched a file). When nothing may read the project (./gate.ts: every allowed
 * vendor blocked, no organisation to bill, no model), the second half is `off` with that reason and the report holds
 * the first half only. A resumed analysis keeps what finished subagents produced (`previous`) and runs only the rest.
 */
import { randomUUID } from 'node:crypto';
import * as z from 'zod';
import {
  CODE_PROFILE,
  createRuntime,
  planInit,
  type CommandRunner,
  type InitProposal,
  type ModelPort,
} from '@cuckcode/agent-runtime';
import type { StandardSchemaV1 } from '@cuckcode/agent-runtime/tools';
import { createCrew, createSpendMeter, type PriceCall } from '@cuckcode/agent-runtime/subagents';
import type {
  CodeImportAnalysis,
  CodeImportAnalysisOff,
  CodeImportAnalysisRun,
  CodeImportInventory,
} from '../../../../src/api/contract/index.ts';
import type { AppServices } from '../../../core/module.ts';
import { modelGovernance } from '../../governance/index.ts';
import { billedAnalysisModel, type AnalysisGovernance, type AnalysisModelContext, type AnalysisWho } from './model.ts';
import { ANALYSIS_ROLES, projectContext, taskFor, type AnalysisRole } from './roles.ts';
import { ephemeralSessions, systemClock } from './sessions.ts';
import { analysisSource, projectReadTools } from './source.ts';
import { parseRoleOutput, type AnalysisOutputs } from './types.ts';

export interface AnalysisModel {
  readonly model: ModelPort;
  /** What one call cost (US dollars), from its usage. */
  readonly price: PriceCall;
}

export interface AnalysisDeps {
  /** The model the subagents call, for the importer (production: ./model.ts); null: no model may read imports here. */
  readonly model: ((who: AnalysisWho, context: AnalysisModelContext) => AnalysisModel) | null;
  /**
   * The project's blocks and its organisation's AI policy (A2d.3), asked before the analysis (./gate.ts) and by every
   * call it makes: the governance API's `modelGovernance` in production. Null turns both off (a verifier's mutant).
   */
  readonly blocked: AnalysisGovernance | null;
  /** The whole analysis' budget in US dollars. */
  readonly budgetUsd: number;
  /** How many subagents run at once. */
  readonly concurrency: number;
  /** Each subagent's wall-time budget. */
  readonly wallMs: number;
  /** Runs `/init`'s commands in the project's sandbox (network none); null: commands stay unproven. */
  readonly commands: ((dir: string) => CommandRunner | null) | null;
  /** Paths no subagent or `/init` reads (beside `/init`'s own secret-path rules); none by default. */
  readonly blockedPaths: (path: string) => boolean;
}

export const DEFAULT_ANALYSIS_DEPS: AnalysisDeps = {
  model: billedAnalysisModel(),
  blocked: modelGovernance,
  budgetUsd: 2,
  concurrency: 3,
  wallMs: 10 * 60_000,
  commands: null,
  blockedPaths: () => false,
};

export interface AnalysisInput {
  /** The project data folder (the config's PROJECT_FOLDER): never read, and where `/init`'s documents go. */
  readonly dataFolder: string;
  readonly name: string;
  readonly dir: string;
  readonly projectId: string;
  readonly who: AnalysisWho;
  readonly services: AppServices;
  /** Why no AI may read the project (./gate.ts), or null: the subagents run. */
  readonly off: CodeImportAnalysisOff | null;
  readonly inventory: CodeImportInventory | null;
  readonly previous: AnalysisOutputs | null;
  readonly previousRuns: readonly CodeImportAnalysisRun[] | null;
  /** Called after each subagent ends, with the state so far (the runner writes it to the item). */
  readonly progress: (analysis: CodeImportAnalysis, outputs: AnalysisOutputs) => Promise<void>;
}

export interface AnalysisResult {
  readonly analysis: CodeImportAnalysis;
  readonly outputs: AnalysisOutputs;
  readonly init: InitProposal;
}

const jsonSchemaOf = (schema: StandardSchemaV1): Readonly<Record<string, unknown>> => {
  try {
    return z.toJSONSchema(schema as unknown as z.ZodType);
  } catch {
    return { type: 'object' };
  }
};

/** A skipped run's note when the gate gave no words of its own. */
const OFF_NOTES: Readonly<Record<CodeImportAnalysisOff['cause'], string>> = {
  'no-model': 'No model may read imported projects on this server.',
  'no-organisation': 'There is no organisation to bill for the analysis.',
  blocked: 'The blocks chosen for this project are not in force, so no AI may read it.',
  'not-asked': 'The import was asked to run no analysis, so no AI read it.',
};

const cents = (value: number): number => Math.round(value * 1e6) / 1e6;

/** Each role's share of `budgetUsd`: its fraction, never more than what the shares before it left. */
export function allocate(roles: readonly AnalysisRole[], budgetUsd: number): ReadonlyMap<string, number> {
  const out = new Map<string, number>();
  let left = budgetUsd;
  for (const role of roles) {
    const share = cents(Math.max(0, Math.min(role.share * budgetUsd, left)));
    out.set(role.key, share);
    left = cents(left - share);
  }
  return out;
}

function commandsText(init: InitProposal): string {
  if (init.commands.length === 0) return 'No build, test or run command was found.';
  return [
    'Commands:',
    ...init.commands.map(
      (command) =>
        `- ${command.purpose}: \`${command.command}\` (${command.source}): ${command.proven ? 'proven' : `not proven (${command.note ?? 'not run'})`}`,
    ),
  ].join('\n');
}

export async function runAnalysis(
  deps: AnalysisDeps,
  input: AnalysisInput,
  signal: AbortSignal,
): Promise<AnalysisResult> {
  const source = analysisSource(input.dir, input.dataFolder, deps.blockedPaths);
  const init = await planInit(
    {
      source,
      runner: deps.commands?.(input.dir) ?? null,
      depth: 'standard',
      projectName: input.name,
      dataFolder: input.dataFolder,
      now: Date.now(),
      blocked: deps.blockedPaths,
    },
    signal,
  );
  // How much of the tree `/init` was given: a cut list is said in the report, never silent.
  const listedOf = (): Pick<CodeImportAnalysis, 'listed'> => {
    const listed = source.listed();
    return listed === null ? {} : { listed };
  };
  const shares = allocate(ANALYSIS_ROLES, deps.budgetUsd);
  const factory = deps.model;
  const off: CodeImportAnalysisOff | null = factory === null ? { cause: 'no-model', detail: null } : input.off;
  if (factory === null || off !== null) {
    const analysis: CodeImportAnalysis = {
      status: 'off',
      budgetUsd: 0,
      costUsd: 0,
      runs: ANALYSIS_ROLES.map((role) => ({
        role: role.key,
        status: 'skipped',
        costUsd: 0,
        budgetUsd: 0,
        steps: 0,
        note: off?.detail ?? OFF_NOTES[off?.cause ?? 'no-model'],
      })),
      off: off ?? { cause: 'no-model', detail: null },
      ...listedOf(),
    };
    return { analysis, outputs: {}, init };
  }
  const { model, price } = factory(input.who, { services: input.services, governance: deps.blocked });
  const meter = createSpendMeter({ price });
  const sessions = ephemeralSessions(randomUUID, systemClock);
  const runtime = createRuntime(
    {
      model: meter.wrap(model),
      toolHost: null,
      sessions,
      memory: null,
      reviewer: null,
      ledger: null,
      placement: null,
      git: null,
      checkpoints: null,
      clock: systemClock,
      newId: randomUUID,
    },
    CODE_PROFILE,
    { jsonSchemaOf, extraToolSets: [projectReadTools(source)] },
  );
  const root = await runtime.createSession({
    projectId: input.projectId,
    title: `Import analysis: ${input.name}`,
    mode: 'plan',
    ceiling: { max: 'plan', reason: 'keys' },
  });
  const crew = createCrew({
    runtime,
    sessions,
    meter,
    clock: systemClock,
    git: null,
    root,
    limit: deps.concurrency,
    // Nobody is there to answer: a subagent that asks is told no (it only reads, so it never needs to).
    askPerson: () => Promise.resolve('deny'),
  });
  const stopAll = () => {
    crew.dispose();
  };
  signal.addEventListener('abort', stopAll, { once: true });
  const outputs: { -readonly [K in keyof AnalysisOutputs]: AnalysisOutputs[K] } = { ...(input.previous ?? {}) };
  const runs = new Map<string, CodeImportAnalysisRun>();
  for (const role of ANALYSIS_ROLES) {
    const before = input.previousRuns?.find((run) => run.role === role.key);
    const kept = outputs[role.key] !== undefined && before !== undefined;
    runs.set(
      role.key,
      kept
        ? before
        : { role: role.key, status: 'queued', costUsd: 0, budgetUsd: shares.get(role.key) ?? 0, steps: 0, note: null },
    );
  }
  const state = (status: CodeImportAnalysis['status']): CodeImportAnalysis => {
    const list = ANALYSIS_ROLES.map((role) => runs.get(role.key)).filter((run) => run !== undefined);
    return {
      status,
      budgetUsd: deps.budgetUsd,
      costUsd: cents(list.reduce((sum, run) => sum + run.costUsd, 0)),
      runs: list,
      ...listedOf(),
    };
  };
  const context = projectContext(input.name, input.inventory);
  try {
    const pending = ANALYSIS_ROLES.filter((role) => runs.get(role.key)?.status === 'queued');
    await Promise.all(
      pending.map(async (role) => {
        const budgetUsd = shares.get(role.key) ?? 0;
        if (budgetUsd <= 0) {
          runs.set(role.key, {
            role: role.key,
            status: 'skipped',
            costUsd: 0,
            budgetUsd: 0,
            steps: 0,
            note: 'No budget was left for it.',
          });
          return;
        }
        const handle = await crew.start({
          parentSessionId: root.id,
          spec: {
            role: role.subagent,
            title: role.title,
            task: taskFor(role, context, role.key === 'build' ? commandsText(init) : null),
            budget: { maxCostUsd: budgetUsd, maxSteps: role.maxSteps, maxWallMs: deps.wallMs },
            mode: 'plan',
            lane: null,
            tier: null,
          },
        });
        runs.set(role.key, { role: role.key, status: 'running', costUsd: 0, budgetUsd, steps: 0, note: null });
        const outcome = await handle.outcome;
        const member = crew.snapshot().members.find((entry) => entry.id === handle.subagentId);
        const parsed = outcome.status === 'done' ? parseRoleOutput(role.key, outcome.summary) : null;
        if (parsed !== null) (outputs as Record<string, unknown>)[role.key] = parsed;
        runs.set(role.key, {
          role: role.key,
          status: parsed !== null ? 'done' : outcome.status === 'stopped' ? 'stopped' : 'failed',
          costUsd: cents(outcome.costUsd),
          budgetUsd,
          steps: member?.steps ?? 0,
          note:
            parsed !== null
              ? null
              : outcome.status === 'stopped'
                ? `Stopped: ${outcome.stopCause ?? 'stopped'}.`
                : outcome.status === 'done'
                  ? 'Its answer was not in the expected shape.'
                  : (outcome.error ?? 'It failed.'),
        });
        await input.progress(state('running'), outputs);
      }),
    );
    signal.throwIfAborted();
  } finally {
    signal.removeEventListener('abort', stopAll);
    crew.dispose();
  }
  return { analysis: state('done'), outputs, init };
}
