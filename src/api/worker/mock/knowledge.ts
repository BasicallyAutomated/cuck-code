/**
 * Plans' and the project knowledge's mock fragment (src/mocks/knowledge.mock.ts), kept in memory for the session with
 * the server's rules in miniature: only a critiqued plan is approved, a comment needs a section the plan has, an edit
 * is a new version, a close keeps the open steps as left open (`closed`, or `done` with none), a new step the agent
 * records under an approved plan (`record_deviation` in its transcript, the mock agent's `plan-cache` scenario) stops
 * it for re-approval, and an invariant or tripwire is accepted or removed.
 */
import type { CodeKnowledge, CodePlan, knowledgeApi } from '../../contract/index.ts';
import { codeApi } from '../../contract/code.ts';
import { ApiFailure } from '../../errors.ts';
import { logParamsOf } from '../backend.ts';
import {
  createKnowledgeMocks,
  MOCK_REVIEWER,
  PLAN_CLOSE_REFUSED,
  planSectionsOf,
  planStoppedReason,
  SAMPLE_INIT,
  SAMPLE_KNOWLEDGE,
  SAMPLE_PLAN,
} from '../../../mocks/knowledge.mock.ts';
import { AGENT_SCRIPT } from '../../../mocks/code/script.ts';
import type { MockFeature, MockFragment } from './context.ts';

export const createKnowledgeMock: MockFeature<typeof knowledgeApi> = (mock) => {
  const data = mock.data.endpoints;
  let plan: CodePlan = SAMPLE_PLAN;
  let knowledge: CodeKnowledge = SAMPLE_KNOWLEDGE;
  // An unknown session or project answers not_found, as a server does (the coding workspace knows which exist; with
  // coding off there is none to check against).
  const sessionKnown = (sessionId: string): void => {
    mock.code?.session(sessionId);
  };
  const projectKnown = (projectId: string): void => {
    mock.code?.sessions(projectId);
  };
  // The agent's `record_deviation` calls already weighed (those before an approval never stop it).
  const weighed = new Set<string>();
  const deviationsIn = (sessionId: string) =>
    (mock.code?.messages(sessionId) ?? []).flatMap((message) =>
      (message.parts ?? []).flatMap((part) =>
        part.type === 'tool_call' && part.name === AGENT_SCRIPT.planCache.deviationTool ? [part] : [],
      ),
    );
  /** The server's scope rule: a new step recorded under the approved plan stops it for re-approval. */
  const sync = (sessionId: string): void => {
    for (const call of deviationsIn(sessionId)) {
      if (weighed.has(call.id)) continue;
      weighed.add(call.id);
      if (plan.status !== 'approved') continue;
      const input = JSON.parse(call.input) as {
        readonly kind?: string;
        readonly title?: string;
        readonly reason?: string;
      };
      if (input.kind !== AGENT_SCRIPT.planCache.newStepKind) continue;
      plan = {
        ...plan,
        status: 'needs_reapproval',
        approvedStepIds: [],
        deviations: [
          ...plan.deviations,
          { at: mock.iso(), stepId: null, reason: planStoppedReason(input.title ?? ''), beyondScope: true },
        ],
        updatedAt: mock.iso(),
      };
    }
  };
  return {
    getCodeSessionPlan: ({ path }, ctx) =>
      mock.query('getCodeSessionPlan', path.sessionId, logParamsOf({ path }), ctx, data.getCodeSessionPlan, (mode) => {
        sessionKnown(path.sessionId);
        sync(path.sessionId);
        return mode === 'empty' ? data.getCodeSessionPlan.empty : { plan: { ...plan, sessionId: path.sessionId } };
      }),
    actOnCodeSessionPlan: ({ path, body }, ctx) =>
      mock.mutation(
        'actOnCodeSessionPlan',
        { sessionId: path.sessionId, action: body.action },
        ctx,
        data.actOnCodeSessionPlan,
        () => {
          sessionKnown(path.sessionId);
          sync(path.sessionId);
          if (body.action === 'close') {
            if (plan.status === 'done' || plan.status === 'closed') throw new ApiFailure(PLAN_CLOSE_REFUSED.error);
            const leftOpen = plan.document.steps
              .filter((step) => plan.progress[step.id] !== 'done' && plan.progress[step.id] !== 'skipped')
              .map((step) => step.id);
            plan = {
              ...plan,
              status: leftOpen.length === 0 ? 'done' : 'closed',
              closure: { at: mock.iso(), by: MOCK_REVIEWER, leftOpen },
              updatedAt: mock.iso(),
            };
            return { plan: { ...plan, sessionId: path.sessionId } };
          }
          if (body.action === 'approve') {
            if (plan.status !== 'critiqued') throw new ApiFailure(data.actOnCodeSessionPlan.error.error);
            // What the agent recorded before this approval never stops it.
            for (const call of deviationsIn(path.sessionId)) weighed.add(call.id);
            // `steps` is 'all' or the chosen step ids.
            const steps = typeof body.steps === 'string' ? plan.document.steps.map((step) => step.id) : [...body.steps];
            plan = {
              ...plan,
              status: 'approved',
              approvedStepIds: steps,
              approvedBy: MOCK_REVIEWER,
              updatedAt: mock.iso(),
            };
          } else if (body.action === 'comment') {
            const sections = planSectionsOf(plan);
            if (!sections.includes(body.section)) throw new ApiFailure(data.actOnCodeSessionPlan.error.error);
            plan = {
              ...plan,
              comments: [
                ...plan.comments,
                { id: mock.newId(), section: body.section, text: body.text, by: MOCK_REVIEWER, at: mock.iso() },
              ],
              updatedAt: mock.iso(),
            };
          } else {
            plan = {
              ...plan,
              version: plan.version + 1,
              document: body.document,
              status: 'critiqued',
              approvedStepIds: [],
              approvedBy: null,
              updatedAt: mock.iso(),
            };
          }
          return { plan: { ...plan, sessionId: path.sessionId } };
        },
      ),
    getCodeKnowledge: ({ path }, ctx) =>
      mock.query('getCodeKnowledge', path.projectId, logParamsOf({ path }), ctx, data.getCodeKnowledge, (mode) => {
        projectKnown(path.projectId);
        return mode === 'empty' ? data.getCodeKnowledge.empty : knowledge;
      }),
    decideCodeKnowledge: ({ path, body }, ctx) =>
      mock.mutation(
        'decideCodeKnowledge',
        { projectId: path.projectId, kind: body.kind, decision: body.decision },
        ctx,
        data.decideCodeKnowledge,
        () => {
          projectKnown(path.projectId);
          const list = body.kind === 'invariant' ? knowledge.invariants : knowledge.tripwires;
          if (!list.some((item) => item.id === body.id)) throw new ApiFailure(data.decideCodeKnowledge.error.error);
          const decide = <T extends { id: string; status: 'proposed' | 'accepted' }>(items: readonly T[]): T[] =>
            body.decision === 'reject'
              ? items.filter((item) => item.id !== body.id)
              : items.map((item) => (item.id === body.id ? { ...item, status: 'accepted' as const } : item));
          knowledge =
            body.kind === 'invariant'
              ? { ...knowledge, invariants: decide(knowledge.invariants) }
              : { ...knowledge, tripwires: decide(knowledge.tripwires) };
          return knowledge;
        },
      ),
    proposeCodeInit: ({ path, body }, ctx) =>
      mock.mutation(
        'proposeCodeInit',
        { projectId: path.projectId, depth: body.depth },
        ctx,
        data.proposeCodeInit,
        () => {
          projectKnown(path.projectId);
          return { ...SAMPLE_INIT, depth: body.depth };
        },
      ),
    applyCodeInit: ({ path, body }, ctx) =>
      mock.mutation(
        'applyCodeInit',
        { projectId: path.projectId, proposalId: body.proposalId },
        ctx,
        data.applyCodeInit,
        () => {
          projectKnown(path.projectId);
          if (body.proposalId !== SAMPLE_INIT.proposalId) throw new ApiFailure(data.applyCodeInit.error.error);
          const accepted = new Set(body.decisions.filter((d) => d.decision !== 'drop').map((d) => d.itemId));
          const items = SAMPLE_INIT.items.filter((item) => accepted.has(item.id));
          return {
            written: items.flatMap((item) => (item.path === null ? [] : [item.path])),
            invariants: items.filter((item) => item.kind === 'invariant').map(() => mock.newId()),
            tripwires: items.filter((item) => item.kind === 'tripwire').map(() => mock.newId()),
            skipped: [],
          };
        },
      ),
  };
};

export const knowledgeMockFragment: MockFragment<typeof knowledgeApi> = {
  data: createKnowledgeMocks,
  needs: [codeApi],
  handlers: createKnowledgeMock,
};
