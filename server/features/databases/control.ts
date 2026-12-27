/**
 * Stopping or restarting a linked deployment (src/api/contract/databases.ts › controlDeployment): through the deploy
 * desk's runner (../deploys/local.ts › runner(): its URL, client id and secret file, never a copy), its hub routes
 * `POST /v1/targets/:id/restart|stop` (deploy-runner/src/api.ts), and only after an app admin's press on an approval card
 * (./cards.ts). A deployment the desk no longer lists, or a desk with no runner, is refused before a card is filed.
 */
import { RunnerClient, RunnerRefused } from '../../../deploy-runner/src/client.ts';
import type {
  ApprovalRequester,
  ControlDeploymentRequest,
  DeploymentControlProposal,
} from '../../../src/api/contract/index.ts';
import { isServerAdmin, type Principal } from '../../core/auth/principal.ts';
import { forbidden, validation } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import { moduleRuns } from '../../core/running-modules.ts';
import { deploysOf } from '../deploys/local.ts';
import { fileCard } from './cards.ts';
import { getDeployment, type StoreEnv } from './service.ts';
import { deskTargets } from './views.ts';

/** What reaches the runner (a proof plants its own). */
export interface RunnerPort {
  control(targetId: string, action: ControlDeploymentRequest['action'], actor: string): Promise<string>;
}

export const controlSeams: { runner: ((services: AppServices) => RunnerPort | null) | null } = { runner: null };

function runnerOf(services: AppServices): RunnerPort | null {
  if (controlSeams.runner !== null) return controlSeams.runner(services);
  if (!moduleRuns(services, 'deploys')) return null;
  const runner = deploysOf(services).runner();
  if (runner === null) return null;
  const client = new RunnerClient({ baseUrl: runner.url, clientId: runner.clientId, secret: runner.secret });
  return {
    async control(targetId, action, actor) {
      try {
        const answer = (await client.call('POST', `/v1/targets/${targetId}/${action}`, { actor })) as {
          message?: unknown;
        };
        return typeof answer.message === 'string' ? answer.message : action === 'stop' ? 'stopped' : 'restarted';
      } catch (error) {
        if (error instanceof RunnerRefused) throw new Error(`The runner refused: ${error.message}`, { cause: error });
        throw error;
      }
    },
  };
}

/**
 * Who may file and decide a stop or restart: this app's admins only (review finding 2). The desk's targets are the
 * app's, not an organisation's (no setting binds a target to one), and every person owns a personal organisation, so
 * an organisation role here would let anyone stop production by pressing their own card.
 */
export const mayControlDeployments = (principal: Principal): boolean => isServerAdmin(principal);

/** Files a stop or restart as a card; the runner is asked only when an admin of this app presses its button. */
export async function controlDeployment(
  env: StoreEnv & { readonly services: AppServices },
  principal: Principal,
  deploymentId: string,
  body: ControlDeploymentRequest,
  requester: ApprovalRequester = { kind: 'code', id: 'deployments', name: 'Deployments', ownerId: principal.userId },
): Promise<DeploymentControlProposal> {
  const record = await getDeployment(env, principal, deploymentId);
  if (!mayControlDeployments(principal))
    throw forbidden('Only this app’s admins stop or restart a deployment (the deploy desk is theirs).');
  const target = deskTargets(env.services).find((each) => each.id === record.targetId);
  if (target === undefined)
    throw validation('The deploy desk does not list this deployment: add it to the desk first.');
  const runner = runnerOf(env.services);
  if (runner === null) throw validation('The deploy desk has no runner: set one in the deploy settings first.');
  const verb = body.action === 'stop' ? 'Stop' : 'Restart';
  const approvalId = await fileCard(env.services, principal, {
    tool: 'deployment_control',
    title: `${verb} ${target.name}`,
    reason: body.reason ?? null,
    args: { deploymentId, targetId: target.id, action: body.action },
    preview: {
      kind: 'command',
      data: { command: `${body.action} ${target.id}${record.url === null ? '' : ` (${record.url})`}` },
    },
    risk: body.action === 'stop' ? 'critical' : 'high',
    requester,
    approveLabel: verb,
    // Decided by an admin of this app only, as the deploy desk's own cards (../deploys/local.ts › decidedByAdmin).
    mayDecide: mayControlDeployments,
    // At the press: the same deployment, still on the desk (review finding 6), else nothing runs.
    run: async () => {
      const now = await getDeployment(env, principal, deploymentId).catch(() => null);
      if (now?.targetId !== target.id || !deskTargets(env.services).some((each) => each.id === target.id))
        throw new Error('The deployment was removed or changed since this card was filed: nothing ran.');
      return runner.control(target.id, body.action, principal.displayName.slice(0, 100) || 'app');
    },
  });
  return { approvalId, action: body.action, targetId: target.id };
}
