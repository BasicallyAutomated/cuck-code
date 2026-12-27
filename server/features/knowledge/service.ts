/**
 * What the person does with a plan and with the project's knowledge (A2.24, A2.26–A2.28), over the files the runtime
 * keeps them in (./files.ts):
 *  - a session's plan: read it; approve it whole or by step (refused unless the critic's last word was clean),
 *    comment on a section, edit it into a new version (critiqued like the model's, never approved by the edit), close
 *    it (./close-plan.ts: its open steps left open, the project's plan document marked closed);
 *  - the project's invariants and tripwires: read them with the modules whose brief went stale, accept or reject;
 *  - `/init`: run it in the project's sandbox and keep the proposal for a while; apply what the person accepted.
 */
import {
  approvePlan,
  closeSessionPlan,
  commentOnPlan,
  editPlan,
  forbiddenPathsOf,
  moduleSnapshots,
  planInit,
  staleModules,
  toolHostRunner,
  toolHostSource,
  inProcessToolHost,
  type InitProposal,
  type ModuleSnapshot,
  type PlanActionResult,
  type PlanDocument,
  type PlanRecord,
} from '@cuckcode/agent-runtime';
import { randomUUID } from 'node:crypto';
import type {
  CodeInitDecision,
  CodeInitDepth,
  CodeInitProposal,
  CodeInitResult,
  CodeKnowledge,
  CodePlanAction,
  CodePlanDocument,
  CodeSessionPlan,
  DecideCodeKnowledgeRequest,
} from '../../../src/api/contract/index.ts';
import type { Mode } from '@cuckcode/agent-runtime';
import type { Principal } from '../../core/auth/principal.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import { HttpError, notFound, validation } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import { moduleRuns } from '../../core/running-modules.ts';
import { deploysOf } from '../deploys/local.ts';
import { openForCode } from '../code/workspace.ts';
import { sessionFor, switchMode } from '../sessions/service.ts';
import { closedNote, markPlanDocumentClosed } from './close-plan.ts';
import { harnessFiles, harnessOpener, type HarnessFiles } from './files.ts';
import { codeInitProposalOf, codeKnowledgeOf, codePlanOf } from './views.ts';

type Opener = () => Promise<{ readonly host: Parameters<typeof inProcessToolHost>[0]; dispose(): Promise<void> }>;

/** The harness's own host on the project (the hosting's `harnessHost`, never a turn's), for what `need` allows. */
function openerOf(services: AppServices, principal: Principal, projectId: string, need: 'read' | 'work'): Opener {
  const open = harnessOpener(services, principal, projectId, need);
  if (open === null) throw new HttpError('unavailable', 'This server opens no harness host for projects.');
  return open;
}

const filesOn = (services: AppServices, principal: Principal, projectId: string, need: 'read' | 'work'): HarnessFiles =>
  harnessFiles(openerOf(services, principal, projectId, need), services.config.PROJECT_FOLDER);

async function withFiles<T>(files: HarnessFiles, work: (files: HarnessFiles) => Promise<T>): Promise<T> {
  try {
    return await work(files);
  } finally {
    await files.close();
  }
}

const signal = (): AbortSignal => new AbortController().signal;

// ── plans ─────────────────────────────────────────────────────────────────────────────────────────────────────────

export async function sessionPlan(
  services: AppServices,
  principal: Principal,
  sessionId: string,
): Promise<CodeSessionPlan> {
  const session = await sessionFor(services, principal, sessionId);
  // Reading it needs only read access (a viewer of the project sees its plan).
  return withFiles(filesOn(services, principal, session.projectId, 'read'), async ({ plans }) => {
    const plan = (await plans.current(sessionId)) ?? (await plans.latest(sessionId));
    return { plan: plan === null ? null : codePlanOf(plan, services.config.PROJECT_FOLDER) };
  });
}

const documentOf = (doc: CodePlanDocument): PlanDocument => ({
  title: doc.title,
  context: doc.context,
  decisions: doc.decisions,
  steps: doc.steps.map((step) => ({ ...step, estimate: null })),
  lanes: [],
  risks: doc.risks,
  assumptions: doc.assumptions,
  knownUnknowns: doc.knownUnknowns,
});

export async function actOnPlan(
  services: AppServices,
  principal: Principal,
  sessionId: string,
  action: CodePlanAction,
): Promise<CodeSessionPlan> {
  const session = await sessionFor(services, principal, sessionId);
  if (action.action === 'close') return closePlanOf(services, principal, session);
  const now = services.now().getTime();
  const plan = await withFiles(
    filesOn(services, principal, session.projectId, 'work'),
    async ({ plans, files, knowledge }) => {
      let result: PlanActionResult;
      if (action.action === 'approve') {
        result = await approvePlan(plans, sessionId, action.steps, now, principal.userId);
      } else if (action.action === 'comment') {
        result = await commentOnPlan(
          plans,
          sessionId,
          { id: randomUUID(), section: action.section, text: action.text, by: principal.userId },
          now,
        );
      } else {
        const invariants = await knowledge.invariants(session.projectId, signal());
        result = await editPlan({
          store: plans,
          probe: { exists: async (path, asking) => (await files.tag(path, asking)) !== null },
          forbidden: forbiddenPathsOf(invariants),
          projectId: session.projectId,
          sessionId,
          document: documentOf(action.document),
          now,
          signal: signal(),
        });
      }
      if (!result.ok) throw validation(`${result.reason.charAt(0).toUpperCase()}${result.reason.slice(1)}.`);
      return result.plan satisfies PlanRecord;
    },
  );
  // Approving is the go-ahead to build, and Plan mode lets nothing but the plan be written: a session still in Plan
  // mode moves to Ask (the code profile's default; every write still asks the person, who can raise the mode). Before
  // this, an approval through the API left the agent told to build with no write tool, and it searched for tools until
  // the supervisor stopped it (2026-11-27, the refactor round). Refused (a ceiling below Ask): it stays, and says so.
  let permissionMode: Mode | undefined;
  if (action.action === 'approve' && session.mode === 'plan') {
    permissionMode = await switchMode(services, principal, sessionId, PLAN_APPROVED_MODE).then(
      (updated) => updated.mode,
      (error: unknown) => {
        services.log.warn({ err: error, sessionId }, 'plans: the approved plan’s session could not leave Plan mode');
        return undefined;
      },
    );
  }
  // The agent is told at once (its next step boundary, else its next turn): an approval it is never told about
  // left it re-checking the plan and working around a block that was gone (2026-11-26, the website test).
  if (action.action === 'approve' && moduleRuns(services, 'deploys')) {
    const steps =
      plan.approvedStepIds.length === plan.document.steps.length
        ? 'every step'
        : `steps ${plan.approvedStepIds.join(', ')}`;
    const mode =
      session.mode !== 'plan'
        ? ''
        : permissionMode === undefined
          ? ' The session is still in Plan mode, so nothing but the plan can be written yet: tell the person to switch the mode, and do not look for other tools.'
          : ` The session left Plan mode for ${modeLabel(permissionMode)}: make the changes with your usual tools.`;
    deploysOf(services)
      .notes()
      .post(
        sessionId,
        `The person approved plan version ${String(plan.version)} (${steps}). Carry on with the approved steps now; there is no need to check the plan's state again.${mode}`,
      );
  }
  return {
    plan: codePlanOf(plan, services.config.PROJECT_FOLDER),
    ...(permissionMode === undefined ? {} : { permissionMode }),
  };
}

/**
 * The person closes the session's plan: the open plan record (its open steps kept as left open) and the project's open
 * plan document (a status line), either or both; refused when neither is open. The agent is told at once.
 */
async function closePlanOf(
  services: AppServices,
  principal: Principal,
  session: { readonly id: string; readonly projectId: string },
): Promise<CodeSessionPlan> {
  const at = services.now();
  const { closed, shown } = await withFiles(
    filesOn(services, principal, session.projectId, 'work'),
    async ({ plans }) => {
      const result = await closeSessionPlan(plans, session.id, at.getTime(), principal.userId);
      const closedPlan = result.ok ? result.plan : null;
      return { closed: closedPlan, shown: closedPlan ?? (await plans.latest(session.id)) };
    },
  );
  const documentClosed = await markPlanDocumentClosed(services, principal, {
    projectId: session.projectId,
    sessionId: session.id,
    at,
    plan: closed,
  });
  if (closed === null && !documentClosed) throw validation('There is no open plan to close.');
  if (moduleRuns(services, 'deploys')) deploysOf(services).notes().post(session.id, closedNote(closed, documentClosed));
  return {
    plan: shown === null ? null : codePlanOf(shown, services.config.PROJECT_FOLDER),
    ...(documentClosed ? { planDocumentClosed: true } : {}),
  };
}

/** The mode an approved plan's session moves to from Plan mode. */
export const PLAN_APPROVED_MODE: Mode = 'ask';

const MODE_LABELS: Readonly<Record<Mode, string>> = {
  plan: 'Plan',
  ask: 'Ask',
  acceptEdits: 'Accept edits',
  auto: 'Auto',
  bypass: 'Bypass',
};
const modeLabel = (mode: Mode): string => MODE_LABELS[mode];

// ── the project's knowledge ───────────────────────────────────────────────────────────────────────────────────────

async function openProject(services: AppServices, principal: Principal, projectId: string, need: 'read' | 'work') {
  return withTenant(services.db, { userId: principal.userId, orgId: principal.org?.id ?? null }, (db) =>
    openForCode(db, services, principal, projectId, need),
  );
}

/**
 * Each module's files now, grouped by the modules the manifest knows (the longest folder that holds the file). The
 * harness's own files (the project data folder) and the files `/init` wrote are not the project's code: they never make a brief stale.
 */
async function snapshotNow(
  open: Opener,
  dataFolder: string,
  modules: readonly string[],
  written: ReadonlySet<string>,
): Promise<Record<string, ModuleSnapshot>> {
  const handle = await open();
  try {
    const entries = await toolHostSource(inProcessToolHost(handle.host)).list(signal());
    const out: Record<string, Record<string, number>> = {};
    const ordered = [...modules].sort((a, b) => b.length - a.length);
    for (const entry of entries) {
      if (entry.path.startsWith(`${dataFolder}/`) || written.has(entry.path)) continue;
      const module =
        ordered.find((id) => id !== '.' && entry.path.startsWith(`${id}/`)) ?? (modules.includes('.') ? '.' : null);
      if (module !== null) (out[module] ??= {})[entry.path] = entry.size;
    }
    return Object.fromEntries(Object.entries(out).map(([module, sizes]) => [module, { files: sizes }]));
  } finally {
    await handle.dispose();
  }
}

export async function projectKnowledge(
  services: AppServices,
  principal: Principal,
  projectId: string,
): Promise<CodeKnowledge> {
  const project = await openProject(services, principal, projectId, 'read');
  const open = openerOf(services, principal, project.id, 'read');
  return withFiles(harnessFiles(open, services.config.PROJECT_FOLDER), async (files) => {
    const manifest = await files.knowledge.manifest(signal());
    const known = Object.keys(manifest.modules);
    const stale =
      known.length === 0
        ? []
        : staleModules(
            manifest.modules,
            await snapshotNow(open, services.config.PROJECT_FOLDER, known, new Set(Object.keys(manifest.files))),
          );
    return codeKnowledgeOf({
      invariants: await files.knowledge.invariants(project.id, signal()),
      tripwires: await files.knowledge.tripwires(project.id, signal()),
      stale,
      appliedAt: manifest.appliedAt,
    });
  });
}

export async function decideKnowledge(
  services: AppServices,
  principal: Principal,
  projectId: string,
  body: DecideCodeKnowledgeRequest,
): Promise<CodeKnowledge> {
  const project = await openProject(services, principal, projectId, 'work');
  const decided = await withFiles(filesOn(services, principal, project.id, 'work'), (files) =>
    files.knowledge.decide(body, project.id, signal()),
  );
  if (!decided) throw notFound(body.kind === 'invariant' ? 'The invariant' : 'The tripwire');
  return projectKnowledge(services, principal, project.id);
}

// ── /init ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Proposals waiting for the person's review: kept for half an hour, a few per server. */
interface Kept {
  readonly userId: string;
  readonly projectId: string;
  readonly proposal: InitProposal;
  readonly at: number;
}
const kept = new WeakMap<AppServices, Map<string, Kept>>();
export const PROPOSAL_TTL_MS = 30 * 60_000;
const MAX_KEPT = 50;

function keptOf(services: AppServices): Map<string, Kept> {
  let map = kept.get(services);
  if (map === undefined) {
    map = new Map();
    kept.set(services, map);
  }
  const now = services.now().getTime();
  for (const [id, entry] of map) if (now - entry.at > PROPOSAL_TTL_MS) map.delete(id);
  while (map.size >= MAX_KEPT) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
  return map;
}

export async function proposeInit(
  services: AppServices,
  principal: Principal,
  projectId: string,
  request: { readonly depth: CodeInitDepth; readonly refresh?: boolean | undefined },
): Promise<CodeInitProposal> {
  const project = await openProject(services, principal, projectId, 'work');
  const open = openerOf(services, principal, project.id, 'work');
  const files = harnessFiles(open, services.config.PROJECT_FOLDER);
  const handle = await open();
  try {
    const host = inProcessToolHost(handle.host);
    await host.setMode('acceptEdits');
    const manifest = await files.knowledge.manifest(signal());
    const proposal = await planInit(
      {
        source: toolHostSource(host),
        runner: toolHostRunner(host),
        depth: request.depth,
        projectName: project.name,
        dataFolder: services.config.PROJECT_FOLDER,
        now: services.now().getTime(),
        previousManifest: request.refresh === true && manifest.appliedAt !== null ? manifest.files : null,
      },
      signal(),
    );
    const proposalId = randomUUID();
    keptOf(services).set(proposalId, {
      userId: principal.userId,
      projectId: project.id,
      proposal,
      at: services.now().getTime(),
    });
    return codeInitProposalOf(proposalId, proposal);
  } finally {
    await handle.dispose();
    await files.close();
  }
}

export async function applyInit(
  services: AppServices,
  principal: Principal,
  projectId: string,
  request: { readonly proposalId: string; readonly decisions: readonly CodeInitDecision[] },
): Promise<CodeInitResult> {
  const project = await openProject(services, principal, projectId, 'work');
  const entry = keptOf(services).get(request.proposalId);
  // Another person's proposal, or another project's, is as absent as an expired one.
  if (entry?.userId !== principal.userId || entry.projectId !== project.id) {
    throw notFound('That /init proposal (it may have expired: run /init again)');
  }
  const report = await withFiles(filesOn(services, principal, project.id, 'work'), (files) =>
    files.knowledge.applyInit(
      {
        projectId: project.id,
        items: entry.proposal.items,
        decisions: request.decisions,
        modules: moduleSnapshots(entry.proposal.index),
        newId: randomUUID,
        now: services.now().getTime(),
      },
      signal(),
    ),
  );
  keptOf(services).delete(request.proposalId);
  return report;
}
