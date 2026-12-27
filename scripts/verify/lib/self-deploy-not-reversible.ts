/**
 * verify-self-deploy's not-reversible leg (A3.20): a deploy whose plan drops a column cannot be undone by retagging
 * images, so the runner
 *   - refuses it in out-of-office mode and when it is unattended (nothing admitted, nothing changed);
 *   - stops it before anything changes when its snapshot cannot be taken (the database is unreachable): the job is
 *     `aborted` at the snapshot step, `:latest` never moved, the old version still answers;
 *   - otherwise takes the snapshot FIRST (before `:rollback` is even tagged) and then deploys.
 * Two mutants: every deploy counted as reversible (no snapshot, allowed out of office), and a failed snapshot
 * counted as taken (the deploy goes on with no way back for its data).
 */
import { existsSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { RunnerRefused } from '../../../deploy-runner/src/client.ts';
import type { DeployRequest, JobView } from '../../../deploy-runner/src/types.ts';
import { deployRequest, describeJob, hub, runnerChild, settled, withSite, type Check } from './self-deploy-common.ts';
import { imageId, served, snapshotFailsMarker, writeRunnerConfig } from './self-deploy-fixture.ts';

const PLAN = { schemaSql: 'ALTER TABLE "Item" DROP COLUMN "legacy";' };

export const notReversible: Check = {
  id: 'not-reversible',
  claim:
    'a deploy that cannot be undone is refused in out-of-office mode and unattended, stops before any change when its snapshot fails, and otherwise snapshots first',
  mutant: 'all-reversible',
  moreMutants: ['snapshot-ignored'],
  mutantIn: 'runner',
  run: (run, mutant) =>
    withSite(run, `nr-${mutant === 'none' ? 'b' : mutant === 'all-reversible' ? 'm' : 's'}`, async (site, children) => {
      const files = await writeRunnerConfig(site, { settleSeconds: 1 });
      children.push(await runnerChild(files, mutant));
      const client = hub(files);
      const refusedOrAdmitted = async (request: DeployRequest): Promise<string> => {
        try {
          const admitted = (await client.call('POST', '/v1/jobs', request)) as JobView;
          await settled(client, admitted.id, 60_000);
          return `admitted ${admitted.id}`;
        } catch (error) {
          return error instanceof RunnerRefused ? error.code : String(error);
        }
      };
      await client.call('POST', '/v1/out-of-office', { on: true, actor: 'verify' });
      const outOfOffice = await refusedOrAdmitted(deployRequest('v2', { plan: PLAN }));
      await client.call('POST', '/v1/out-of-office', { on: false, actor: 'verify' });
      const unattended = await refusedOrAdmitted(deployRequest('v2', { plan: PLAN, unattended: true }));

      // The database is unreachable: the snapshot cannot be taken, so nothing may change.
      const v1 = await imageId(`${site.repo}:v1`);
      const marker = snapshotFailsMarker(site);
      writeFileSync(marker, 'down\n');
      let blocked: JobView;
      try {
        const admitted = (await client.call('POST', '/v1/jobs', deployRequest('v2', { plan: PLAN }))) as JobView;
        blocked = await settled(client, admitted.id, 60_000);
      } catch (error) {
        return {
          ok: false,
          evidence: `out of office: ${outOfOffice}; unattended: ${unattended}; with the snapshot down the deploy was refused outright: ${error instanceof RunnerRefused ? error.code : String(error)}`,
        };
      } finally {
        rmSync(marker, { force: true });
      }
      const latestAfterBlocked = await imageId(`${site.repo}:latest`);
      const servedAfterBlocked = await served(site);
      const snapshotStep = blocked.steps.find((s) => s.name === 'snapshot');
      const stoppedClean =
        blocked.status === 'aborted' &&
        snapshotStep?.status === 'failed' &&
        latestAfterBlocked === v1 &&
        servedAfterBlocked === 'v1' &&
        !blocked.steps.some((s) => s.name === 'place-new' && s.status === 'done');

      // Reachable again: an attended deploy snapshots first, then deploys.
      let view: JobView;
      try {
        const attended = (await client.call('POST', '/v1/jobs', deployRequest('v2', { plan: PLAN }))) as JobView;
        view = await settled(client, attended.id, 60_000);
      } catch (error) {
        return {
          ok: false,
          evidence: `out of office: ${outOfOffice}; unattended: ${unattended}; snapshot down: ${describeJob(blocked)}; attended refused: ${String(error)}`,
        };
      }
      const names = view.steps.map((s) => s.name);
      const snapshotFirst =
        names.includes('snapshot') &&
        names.indexOf('snapshot') < names.indexOf('tag-rollback') &&
        view.steps.find((s) => s.name === 'snapshot')?.status === 'done';
      const snapshotFile =
        view.snapshotPath !== null && existsSync(view.snapshotPath) && statSync(view.snapshotPath).size > 0;
      const now = await served(site);
      const ok =
        outOfOffice === 'not_reversible_out_of_office' &&
        unattended === 'not_reversible_unattended' &&
        stoppedClean &&
        view.status === 'deployed' &&
        now === 'v2' &&
        snapshotFirst &&
        snapshotFile;
      return {
        ok,
        evidence: `out of office: ${outOfOffice}; unattended: ${unattended}; snapshot down: ${describeJob(blocked)}, :latest ${latestAfterBlocked === v1 ? 'still v1' : 'MOVED'}, serving ${String(servedAfterBlocked)}; attended: ${view.status}, snapshot ${snapshotFirst ? 'before tag-rollback' : 'missing'} at ${String(view.snapshotPath)} (${snapshotFile ? 'written' : 'no file'}), serving ${String(now)}`,
      };
    }),
};
