/**
 * The `deploys` folder (A3.20, tier 3): what the agent may know and ask about deploys. Deploys are carried out by the
 * detached deploy runner (docs/deploy-runner.md), never inside the agent's turn, and a deploy runs only after a person
 * accepts its card (whenever they get to it: the turn that asked may have ended by then). So the agent gets two reads
 * and one request that only PARKS an approval:
 *
 *   list_deploy_targets  the deployments this project may deploy to, what each serves and whether one is in flight
 *   get_deploy_job       a job's status, steps, reversibility and recent log lines
 *   request_deploy       files the approval card (target, version, what changes besides the images); it never deploys
 *
 * The runtime holds no runner client and no secret: all three go through a `DeployAccess` the HOST supplies (the
 * server's deploys feature, over the HMAC channel to the runner).
 */
import { defineTool, defineToolSet, type AgentToolResult, type ToolSet } from '../types.ts';
import { f, object } from '../shared/schema.ts';

export type DeployJobStatus =
  'running' | 'deployed' | 'succeeded' | 'rolling_back' | 'rolled_back' | 'aborted' | 'failed';

export interface DeployTargetInfo {
  readonly id: string;
  readonly name: string;
  readonly currentVersion: string | null;
  /** A deploy of this target is in flight (its lock is held). */
  readonly deploying: boolean;
  /** A deploy is live but not yet confirmed: a new one is refused until it is (its way back would be lost). */
  readonly awaitingConfirmation: boolean;
  readonly lastJob: { readonly id: string; readonly version: string; readonly status: DeployJobStatus } | null;
}

export interface DeployJobInfo {
  readonly id: string;
  readonly targetId: string;
  readonly version: string;
  readonly status: DeployJobStatus;
  readonly reversible: boolean;
  /** Why it cannot be undone automatically (empty when reversible). */
  readonly notReversibleBecause: readonly string[];
  readonly reason: string | null;
  readonly previousVersion: string | null;
  readonly snapshotPath: string | null;
  readonly steps: readonly { readonly name: string; readonly status: string; readonly detail: string | null }[];
  /** The last lines of the job's log. */
  readonly log: readonly string[];
}

export type DeployRequestAnswer =
  | {
      readonly status: 'awaiting_approval';
      readonly approvalId: string;
      readonly reversible: boolean;
      readonly notReversibleBecause: readonly string[];
      /** Earlier cards of this session for the same target that this one replaced (marked superseded). */
      readonly supersedes?: readonly string[];
    }
  | { readonly status: 'refused'; readonly reason: string };

export type DeployWithdrawAnswer =
  | { readonly status: 'withdrawn'; readonly approvalId: string }
  | { readonly status: 'not_pending'; readonly state: string }
  | { readonly status: 'not_found' };

export interface DeployAccess {
  /** The targets the session's project may deploy to; null when the runner cannot be reached. */
  targets(sessionId: string, signal: AbortSignal): Promise<readonly DeployTargetInfo[] | null>;
  job(sessionId: string, jobId: string, signal: AbortSignal): Promise<DeployJobInfo | 'not_found' | 'unreachable'>;
  /** Files the approval card. Nothing is deployed until a person accepts it. */
  request(
    request: {
      readonly sessionId: string;
      readonly targetId: string;
      readonly version: string;
      readonly why: string;
      readonly schemaSql?: string;
      readonly postPush?: readonly { readonly name: string; readonly writesData: boolean }[];
      readonly dataMigrations?: readonly string[];
    },
    signal: AbortSignal,
  ): Promise<DeployRequestAnswer>;
  /** Takes back a still-pending card this session filed (never another session's). Absent: no withdraw tool. */
  withdraw?(request: { readonly sessionId: string; readonly approvalId: string }): Promise<DeployWithdrawAnswer>;
}

const TARGET = /^[a-z][a-z0-9-]{1,39}$/;
const VERSION = /^(?!latest$|rollback$)[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const JOB = /^[0-9a-f-]{36}$/;
const STEP = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,79}$/;

const listInput = object({});
const jobInput = object({
  job_id: f.string('The deploy job id (from list_deploy_targets or a request).', { min: 36, max: 36 }),
});
const withdrawInput = object({
  approval_id: f.string('The card id request_deploy returned ("deploy-…", or the id after the prefix).', {
    min: 8,
    max: 80,
  }),
});
const requestInput = object({
  target_id: f.string('The deploy target id, from list_deploy_targets.', { min: 2, max: 40 }),
  version: f.string(
    'The image version tag to deploy (already built and loaded on the deploy machine). Never "latest" or "rollback".',
    {
      min: 1,
      max: 64,
    },
  ),
  why: f.string('One or two sentences for the person deciding: what this deploy ships.', { min: 1, max: 500 }),
  schema_sql: f
    .string(
      'The schema change the deploy applies, as SQL (for example from a migration diff). Leave out when there is none.',
      { max: 200_000 },
    )
    .optional(),
  post_push_writing_data: f
    .strings(
      'Names of steps after the schema change that WRITE data (backfills, seeds). Each makes the deploy not reversible.',
      32,
    )
    .optional(),
  post_push_read_only: f
    .strings('Names of steps after the schema change that only read or build indexes.', 32)
    .optional(),
  data_migrations: f
    .strings('Named data migrations this deploy runs. Each makes the deploy not reversible.', 32)
    .optional(),
});

export function createDeployToolSet(access: DeployAccess): ToolSet {
  const withdraw = access.withdraw?.bind(access);
  return defineToolSet('deploys', () => [
    defineTool({
      name: 'list_deploy_targets',
      description:
        "Lists the deployments this project may deploy to: each one's id, the version it serves now, whether a deploy is in flight, " +
        'whether the last deploy is still waiting to be confirmed (a new deploy is refused until it is, so its way back is never lost), ' +
        'and the last job. It deploys nothing. If the deploy runner cannot be reached the answer says so: that is not "no targets".',
      input: listInput.schema,
      inputJsonSchema: listInput.json,
      readOnly: true,
      effect: 'network',
      tier: 3,
      target: () => 'deploy targets',
      async execute(context): Promise<AgentToolResult<unknown>> {
        const targets = await access.targets(context.session.id, context.signal);
        if (targets === null)
          return { ok: false, reason: 'gap', message: 'the deploy runner cannot be reached right now' };
        return { ok: true, value: { targets } };
      },
    }),
    defineTool({
      name: 'get_deploy_job',
      description:
        'Reads one deploy job: its status (running, deployed and waiting for confirmation, succeeded, rolling back, rolled back, aborted ' +
        'before anything changed, or failed and needing a person), each step, whether it could be undone automatically and why not, the ' +
        'snapshot taken before a deploy that cannot, and the last log lines. A deploy keeps running on the runner whether or not anyone ' +
        'watches; reading it changes nothing.',
      input: jobInput.schema,
      inputJsonSchema: jobInput.json,
      readOnly: true,
      effect: 'network',
      tier: 3,
      target: (input) => `deploy job ${input.job_id}`,
      async execute(context, input): Promise<AgentToolResult<unknown>> {
        if (!JOB.test(input.job_id)) return { ok: false, reason: 'invalid', message: 'not a job id' };
        const job = await access.job(context.session.id, input.job_id, context.signal);
        if (job === 'not_found') return { ok: false, reason: 'gap', message: 'no such deploy job' };
        if (job === 'unreachable')
          return { ok: false, reason: 'gap', message: 'the deploy runner cannot be reached right now' };
        return { ok: true, value: job };
      },
    }),
    defineTool({
      name: 'request_deploy',
      description:
        'Asks a person to approve a deploy: it files an approval card naming the target, the version and everything the deploy changes ' +
        "besides its images, and returns the card's id. IT DOES NOT DEPLOY. Only after a person accepts the card does the deploy runner " +
        'carry it out, on its own machine, with an automatic rollback if the deployment is not healthy in time. State every schema change ' +
        'and every data-writing step: a deploy that drops or alters a column, writes data or runs a data migration cannot be undone by a ' +
        'rollback, so the runner snapshots first, never runs it unattended and refuses it in out-of-office mode. Never claim a deploy ' +
        'happened because this tool answered; watch it with get_deploy_job once the person has accepted. You need not keep your ' +
        'turn open for the card: end it when your work is done. The person may accept the card later, and what became of the ' +
        'deploy is noted in this session (at your next step if a turn is running, else at the start of its next turn). To update ' +
        'THIS app itself (its own deployment, when list_deploy_targets offers it), give only the target and a commit of its main ' +
        'branch (or "main") as the version, and no schema or steps: the app works out the plan from the code itself, and a plan you ' +
        'supply is refused. It builds first; then the app restarts (a running turn pauses at its next step and continues after the ' +
        'update), and a [deploy] note tells you which build you now run on.',
      input: requestInput.schema,
      inputJsonSchema: requestInput.json,
      readOnly: false,
      effect: 'network',
      tier: 3,
      target: (input) => `deploy ${input.version} to ${input.target_id}`,
      async execute(context, input): Promise<AgentToolResult<unknown>> {
        if (!TARGET.test(input.target_id)) return { ok: false, reason: 'invalid', message: 'not a target id' };
        if (!VERSION.test(input.version))
          return { ok: false, reason: 'invalid', message: 'not a version tag (and never latest or rollback)' };
        const steps = [
          ...(input.post_push_writing_data ?? []),
          ...(input.post_push_read_only ?? []),
          ...(input.data_migrations ?? []),
        ];
        const bad = steps.find((name) => !STEP.test(name));
        if (bad !== undefined) return { ok: false, reason: 'invalid', message: `not a step name: ${bad.slice(0, 60)}` };
        const postPush = [
          ...(input.post_push_writing_data ?? []).map((name) => ({ name, writesData: true })),
          ...(input.post_push_read_only ?? []).map((name) => ({ name, writesData: false })),
        ];
        const answer = await access.request(
          {
            sessionId: context.session.id,
            targetId: input.target_id,
            version: input.version,
            why: input.why,
            ...(input.schema_sql === undefined ? {} : { schemaSql: input.schema_sql }),
            ...(postPush.length === 0 ? {} : { postPush }),
            ...(input.data_migrations === undefined ? {} : { dataMigrations: input.data_migrations }),
          },
          context.signal,
        );
        return answer.status === 'refused'
          ? { ok: false, reason: 'refused', message: answer.reason }
          : { ok: true, value: answer };
      },
    }),
    ...(withdraw === undefined
      ? []
      : [
          defineTool({
            name: 'withdraw_deploy_request',
            description:
              'Takes back a deploy card YOU filed with request_deploy while it is still waiting for a person: it comes off the ' +
              'Approvals page and nothing is deployed. It cannot touch a card another session filed, and it never decides a card ' +
              '(a card already accepted or declined answers not_pending). Filing a new request_deploy for the same target also ' +
              'replaces your earlier pending card, so this is for cards you no longer want at all.',
            input: withdrawInput.schema,
            inputJsonSchema: withdrawInput.json,
            readOnly: false,
            effect: 'network',
            tier: 3,
            target: (input) => `withdraw deploy card ${input.approval_id}`,
            async execute(context, input): Promise<AgentToolResult<unknown>> {
              const answer = await withdraw({
                sessionId: context.session.id,
                approvalId: input.approval_id,
              });
              return answer.status === 'not_found'
                ? { ok: false, reason: 'gap', message: 'no pending deploy card of this session has that id' }
                : { ok: true, value: answer };
            },
          }),
        ]),
  ]);
}

/** The folder's registered default: empty until a host supplies its access (see `createDeployToolSet`). */
export const toolset: ToolSet = defineToolSet('deploys', () => []);
