/** The runtime's plan, knowledge and `/init` records as the contract shows them (src/api/contract/knowledge.ts). */
import type { InitProposal, Invariant, PlanRecord, StoredTripwire, StaleModule } from '@cuckcode/agent-runtime';
import { planMarkdown, planPath } from '@cuckcode/agent-runtime';
import type {
  CodeInitProposal,
  CodeInvariant,
  CodeKnowledge,
  CodePlan,
  CodeTripwire,
  CodeTripwireTrigger,
} from '../../../src/api/contract/index.ts';

const iso = (ms: number): string => new Date(ms).toISOString();

const closureOf = (plan: PlanRecord): Pick<CodePlan, 'closure'> => {
  const closure = plan.closure ?? null;
  return closure === null ? {} : { closure: { at: iso(closure.at), by: closure.by, leftOpen: closure.leftOpen } };
};

export function codePlanOf(plan: PlanRecord, dataFolder: string): CodePlan {
  const doc = plan.document;
  return {
    id: plan.id,
    sessionId: plan.sessionId,
    version: plan.version,
    status: plan.status,
    document: {
      title: doc.title,
      context: doc.context,
      decisions: doc.decisions,
      steps: doc.steps.map((step) => ({
        id: step.id,
        title: step.title,
        files: step.files,
        reuses: step.reuses,
        check: step.check,
        laneId: step.laneId,
      })),
      risks: doc.risks,
      assumptions: doc.assumptions,
      knownUnknowns: doc.knownUnknowns,
    },
    progress: plan.progress,
    problems: plan.critique?.problems ?? [],
    approvedStepIds: plan.approvedStepIds,
    approvedBy: plan.approvedBy ?? null,
    comments: (plan.comments ?? []).map((comment) => ({ ...comment, at: iso(comment.at) })),
    deviations: plan.deviations.map((deviation) => ({ ...deviation, at: iso(deviation.at) })),
    ...closureOf(plan),
    path: planPath(dataFolder, plan.id),
    markdown: planMarkdown(plan),
    updatedAt: iso(plan.updatedAt),
  };
}

const triggerOf = (trigger: StoredTripwire['trigger']): CodeTripwireTrigger => ({
  pathGlob: trigger.pathGlob ?? null,
  pattern: trigger.pattern ?? null,
  toolName: trigger.toolName ?? null,
});

export const codeInvariantOf = (item: Invariant): CodeInvariant => ({
  id: item.id,
  title: item.title,
  why: item.why,
  rule: item.rule,
  severity: item.severity,
  origin: item.origin,
  status: item.status,
});

export const codeTripwireOf = (item: StoredTripwire): CodeTripwire => ({
  id: item.id,
  title: item.title,
  trigger: triggerOf(item.trigger),
  status: item.status,
  text: item.text,
});

export function codeKnowledgeOf(input: {
  readonly invariants: readonly Invariant[];
  readonly tripwires: readonly StoredTripwire[];
  readonly stale: readonly StaleModule[];
  readonly appliedAt: number | null;
}): CodeKnowledge {
  return {
    invariants: input.invariants.map(codeInvariantOf),
    tripwires: input.tripwires.map(codeTripwireOf),
    staleModules: input.stale,
    appliedAt: input.appliedAt === null ? null : iso(input.appliedAt),
  };
}

export function codeInitProposalOf(proposalId: string, proposal: InitProposal): CodeInitProposal {
  return {
    proposalId,
    depth: proposal.depth,
    items: proposal.items.map((item) => ({
      id: item.id,
      kind: item.kind,
      title: item.title,
      path: item.path,
      content: item.content,
      action: item.action,
      invariant:
        item.invariant === null
          ? null
          : {
              title: item.invariant.title,
              why: item.invariant.why,
              rule: item.invariant.rule,
              severity: item.invariant.severity,
              origin: item.invariant.origin,
            },
      tripwire:
        item.tripwire === null ? null : { trigger: triggerOf(item.tripwire.trigger), text: item.tripwire.memoryText },
    })),
    keptFiles: proposal.keptFiles,
    keptTargets: proposal.keptTargets,
    commands: proposal.commands.map((command) => ({
      purpose: command.purpose,
      command: command.command,
      proven: command.proven,
      note: command.note,
    })),
    explorers: proposal.explorers,
  };
}
