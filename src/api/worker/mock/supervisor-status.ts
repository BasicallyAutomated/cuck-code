/**
 * The supervisor chip's mock fragment: serves the variants in src/mocks/supervisor-status.mock.ts. A threshold save
 * (or a protections save) replaces the layer it names and the effective values follow; resuming the tripwire answers it armed again.
 */
import type {
  CodeSupervisorStatus,
  SpendTripwireStatus,
  SupervisorProtectionValues,
  SupervisorThresholdValues,
  supervisorStatusApi,
} from '../../contract/index.ts';
import { codeApi } from '../../contract/code.ts';
import { createSupervisorStatusMocks } from '../../../mocks/supervisor-status.mock.ts';
import type { MockFeature, MockFragment } from './context.ts';

export const createSupervisorStatusMock: MockFeature<typeof supervisorStatusApi> = (mock) => {
  const data = mock.data.endpoints;
  let saved: CodeSupervisorStatus | null = null;
  let tripwire: SpendTripwireStatus | null = null;
  const status = (projectId: string, base: CodeSupervisorStatus): CodeSupervisorStatus => {
    mock.code?.requireProject(projectId);
    return { ...(saved ?? base), projectId };
  };
  return {
    getCodeSupervisor: ({ path }, ctx) => {
      const variants = data.getCodeSupervisor;
      return mock.query('getCodeSupervisor', path.projectId, null, ctx, variants, (mode) =>
        status(path.projectId, mode === 'empty' ? variants.empty : variants.populated),
      );
    },
    updateCodeSupervisorThresholds: ({ path, body }, ctx) => {
      const variants = data.updateCodeSupervisorThresholds;
      return mock.mutation('updateCodeSupervisorThresholds', null, ctx, variants, () => {
        const before = status(path.projectId, data.getCodeSupervisor.populated);
        const layers = {
          ...before.thresholds,
          ...(body.scope === 'project' ? { project: body.thresholds } : { organization: body.thresholds }),
        };
        const defaults: SupervisorThresholdValues = data.getCodeSupervisor.empty.thresholds.effective;
        saved = {
          ...before,
          thresholds: { ...layers, effective: { ...defaults, ...layers.organization, ...layers.project } },
        };
        return saved;
      });
    },
    updateCodeSupervisorProtections: ({ path, body }, ctx) => {
      const variants = data.updateCodeSupervisorProtections;
      return mock.mutation('updateCodeSupervisorProtections', null, ctx, variants, () => {
        const before = status(path.projectId, data.getCodeSupervisor.populated);
        const layers = {
          ...before.protections,
          ...(body.scope === 'project' ? { project: body.protections } : { organization: body.protections }),
        };
        const defaults: SupervisorProtectionValues = data.getCodeSupervisor.empty.protections.effective;
        saved = {
          ...before,
          protections: { ...layers, effective: { ...defaults, ...layers.organization, ...layers.project } },
        };
        return saved;
      });
    },
    getSpendTripwire: (_params, ctx) => {
      const variants = data.getSpendTripwire;
      return mock.query('getSpendTripwire', undefined, null, ctx, variants, (mode) =>
        mode === 'empty' ? variants.empty : (tripwire ?? variants.populated),
      );
    },
    updateSpendTripwire: ({ body }, ctx) => {
      const variants = data.updateSpendTripwire;
      return mock.mutation('updateSpendTripwire', null, ctx, variants, () => {
        const before = tripwire ?? data.getSpendTripwire.populated;
        const { rules, resumeGraceMinutes, relative, ...settings } = body;
        const spentOf = (id: string) => {
          const rule = before.rules.find((known) => known.id === id);
          return { billedUsd: rule?.billedUsd ?? 0, equivalentUsd: rule?.equivalentUsd ?? 0 };
        };
        tripwire = {
          ...before,
          settings: { ...before.settings, ...settings },
          ...(rules === undefined ? {} : { rules: rules.map((rule) => ({ ...rule, ...spentOf(rule.id) })) }),
          ...(resumeGraceMinutes === undefined ? {} : { resumeGraceMinutes }),
          ...(relative === undefined ? {} : { relative }),
        };
        return tripwire;
      });
    },
    resumeSpendTripwire: (_params, ctx) => {
      const variants = data.resumeSpendTripwire;
      return mock.mutation('resumeSpendTripwire', null, ctx, variants, () => {
        const before = tripwire ?? data.getSpendTripwire.populated;
        const graceUntil = new Date(mock.now() + before.resumeGraceMinutes * 60_000).toISOString();
        tripwire = { ...before, state: 'armed', trip: null, graceUntil };
        return tripwire;
      });
    },
    // @gen:handlers
  };
};

/** The supervisor chip's fragment for the mock backend's table (./fragments.ts): loaded on its first request. */
export const supervisorStatusMockFragment: MockFragment<typeof supervisorStatusApi> = {
  needs: [codeApi],
  data: createSupervisorStatusMocks,
  handlers: createSupervisorStatusMock,
};
