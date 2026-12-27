/** Missing-tool reports' mock fragment: one read, answered from src/mocks/capability-gaps.mock.ts. */
import type { capabilityGapsApi } from '../../contract/index.ts';
import { createCapabilityGapsMocks } from '../../../mocks/capability-gaps.mock.ts';
import type { MockFeature, MockFragment } from './context.ts';

export const createCapabilityGapsMock: MockFeature<typeof capabilityGapsApi> = (mock) => {
  const data = mock.data.endpoints;
  return {
    getCapabilityGaps: (_params, ctx) =>
      mock.query('getCapabilityGaps', undefined, {}, ctx, data.getCapabilityGaps, (mode) =>
        mode === 'empty' ? data.getCapabilityGaps.empty : data.getCapabilityGaps.populated,
      ),
  };
};

export const capabilityGapsMockFragment: MockFragment<typeof capabilityGapsApi> = {
  data: createCapabilityGapsMocks,
  handlers: createCapabilityGapsMock,
};
