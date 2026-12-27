/**
 * A plan that cannot be loaded is said where it would be approved (2026-12-23: the page refused the answer and
 * showed nothing, while the agent waited for an approval nobody could give).
 */
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ApiClient } from '../../../../src/api/index.ts';
import type { CodePlan, CodeSessionPlan } from '../../../../src/api/contract/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { workspaceKeys } from '../../../../src/features/code/queries.ts';
import type { AgentController, AgentState } from '../../../../src/features/code/state/agent.ts';
import { WorkspaceContext, type WorkspaceValue } from '../../../../src/features/code/state/workspace.ts';
import { PlanApprovalBar } from '../../../../src/features/code/views/plan/PlanApprovalBar.tsx';
import { createTestServices, TestProviders } from '../../shell/harness.tsx';

afterEach(cleanup);

const PLAN = {
  id: 'p',
  sessionId: 'A',
  version: 1,
  status: 'critiqued',
  document: { title: 'Dev toolkit', steps: [{ id: 's1', check: 'c'.repeat(1167) }] },
  problems: [],
  deviations: [],
} as unknown as CodePlan;

function draw(load: () => Promise<CodeSessionPlan>, compact = false) {
  const state = { status: 'ready', session: { id: 'A' }, messages: [] } as unknown as AgentState;
  const agent = { state: () => state, subscribe: () => () => undefined } as unknown as AgentController;
  const api = new Proxy({} as ApiClient, {
    get: (_target, property) => {
      if (property === 'subscribe') return () => () => undefined;
      if (property === 'getCodeSessionPlan') return load;
      return () => Promise.reject(new Error('not in this test'));
    },
  });
  const workspace = { agent, keys: workspaceKeys('p1', 'server') } as unknown as WorkspaceValue;
  render(
    <TestProviders services={createTestServices({ api })}>
      <WorkspaceContext value={workspace}>
        <PlanApprovalBar compact={compact} />
      </WorkspaceContext>
    </TestProviders>,
  );
}
const retry = { name: t('code.plan.review.loadRetry') };

describe('the approval bar when the plan cannot be loaded', () => {
  it.each([
    ['desk', false, 'code.plan.review.loadFailedTitle', 'code.plan.review.approvePlan'],
    ['phone', true, 'code.plan.review.loadFailedShort', 'code.plan.review.approveShort'],
  ] as const)(
    '%s: says so, and Try again brings the plan to approve',
    async (_name, compact, failed, approve) => {
      let broken = true;
      draw(() => (broken ? Promise.reject(new Error('bad answer')) : Promise.resolve({ plan: PLAN })), compact);
      expect(await screen.findByText(t(failed), {}, { timeout: 8000 })).toBeInTheDocument();
      broken = false;
      await userEvent.click(screen.getByRole('button', retry));
      expect(await screen.findByRole('button', { name: t(approve) }, { timeout: 8000 })).toBeInTheDocument();
      expect(screen.queryByRole('button', retry)).not.toBeInTheDocument();
    },
    20_000,
  );

  it('a chat with no plan shows nothing', async () => {
    const load = vi.fn(() => Promise.resolve<CodeSessionPlan>({ plan: null }));
    draw(load);
    await vi.waitFor(() => {
      expect(load).toHaveBeenCalled();
    });
    expect(screen.queryAllByRole('button')).toEqual([]);
    expect(screen.queryByText(t('code.plan.review.loadFailedTitle'))).not.toBeInTheDocument();
  });
});
