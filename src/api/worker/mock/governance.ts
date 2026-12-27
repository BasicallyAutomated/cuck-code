/** Admin › Governance's mock fragment: answered from src/mocks/governance.mock.ts (writes echo the populated report). */
import { codeApi } from '../../contract/code.ts';
import type { governanceApi } from '../../contract/index.ts';
import { createGovernanceMocks } from '../../../mocks/governance.mock.ts';
import { blockOf } from '../../../mocks/code-data-trail.mock.ts';
import type { MockFeature, MockFragment } from './context.ts';

export const createGovernanceMock: MockFeature<typeof governanceApi> = (mock) => {
  const data = mock.data.endpoints;
  const pick =
    <T>(variants: { readonly populated: T; readonly empty: T }) =>
    (mode: 'serve' | 'empty'): T =>
      mode === 'empty' ? variants.empty : variants.populated;
  return {
    getComputeQuotas: (_params, ctx) =>
      mock.query('getComputeQuotas', undefined, {}, ctx, data.getComputeQuotas, pick(data.getComputeQuotas)),
    updateComputeQuota: ({ body }, ctx) =>
      mock.mutation('updateComputeQuota', body.scopeId, ctx, data.updateComputeQuota, () => ({
        ...data.updateComputeQuota.success,
        usage: data.updateComputeQuota.success.usage.map((row) =>
          row.scope === body.scope && row.scopeId === body.scopeId
            ? {
                ...row,
                quota: {
                  scope: body.scope,
                  scopeId: body.scopeId,
                  maxMachineMinutes: body.maxMachineMinutes,
                  maxConcurrentSandboxes: body.maxConcurrentSandboxes,
                  overflow: body.overflow,
                  setAt: new Date(mock.now()).toISOString(),
                },
              }
            : row,
        ),
      })),
    getSafetyScans: (_params, ctx) =>
      mock.query('getSafetyScans', undefined, {}, ctx, data.getSafetyScans, pick(data.getSafetyScans)),
    updateSafetyPolicy: ({ body }, ctx) =>
      mock.mutation('updateSafetyPolicy', null, ctx, data.updateSafetyPolicy, () => ({
        ...data.updateSafetyPolicy.success,
        policy: body,
      })),
    scanCodeProjectSafety: ({ path: { projectId } }, ctx) =>
      mock.mutation('scanCodeProjectSafety', projectId, ctx, data.scanCodeProjectSafety, () => {
        // An unknown code project answers not_found, like the code module's own routes (null: code is switched off).
        mock.code?.requireProject(projectId);
        return {
          ...data.scanCodeProjectSafety.success,
          projectId,
          trigger: 'manual' as const,
          at: new Date(mock.now()).toISOString(),
        };
      }),
    getCostReport: ({ query }, ctx) =>
      mock.query('getCostReport', undefined, query, ctx, data.getCostReport, pick(data.getCostReport)),
    getTierReport: ({ query }, ctx) =>
      mock.query('getTierReport', undefined, query, ctx, data.getTierReport, pick(data.getTierReport)),
    getAiPolicy: (_params, ctx) =>
      mock.query('getAiPolicy', undefined, {}, ctx, data.getAiPolicy, pick(data.getAiPolicy)),
    updateAiPolicy: ({ body }, ctx) =>
      mock.mutation('updateAiPolicy', null, ctx, data.updateAiPolicy, () => ({
        ...data.updateAiPolicy.success,
        policy: body,
        stored: true,
        updatedAt: new Date(mock.now()).toISOString(),
      })),
    getOrgBlocks: (_params, ctx) =>
      mock.query('getOrgBlocks', undefined, {}, ctx, data.getOrgBlocks, pick(data.getOrgBlocks)),
    updateOrgBlocks: ({ body }, ctx) =>
      mock.mutation('updateOrgBlocks', null, ctx, data.updateOrgBlocks, () => ({
        ...data.updateOrgBlocks.success,
        blocks: body.blocks.map((block, n) => blockOf(n + 1, 'org', block, 0)),
      })),
    getWebSearchSetting: (_params, ctx) =>
      mock.query('getWebSearchSetting', undefined, {}, ctx, data.getWebSearchSetting, pick(data.getWebSearchSetting)),
    updateWebSearchSetting: ({ body }, ctx) =>
      mock.mutation('updateWebSearchSetting', null, ctx, data.updateWebSearchSetting, () => ({
        ...data.updateWebSearchSetting.success,
        provider: body.provider,
        source: 'saved' as const,
        searxngUrl: body.searxngUrl === undefined ? data.updateWebSearchSetting.success.searxngUrl : body.searxngUrl,
        updatedAt: new Date(mock.now()).toISOString(),
      })),
    testWebSearchSetting: (_params, ctx) =>
      mock.mutation(
        'testWebSearchSetting',
        null,
        ctx,
        data.testWebSearchSetting,
        () => data.testWebSearchSetting.success,
      ),
  };
};

export const governanceMockFragment: MockFragment<typeof governanceApi> = {
  // Reads the code workspace (an unknown code project answers not_found).
  needs: [codeApi],
  data: createGovernanceMocks,
  handlers: createGovernanceMock,
};
