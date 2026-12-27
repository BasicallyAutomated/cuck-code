/** The service status's mock fragment: a healthy service (`?serviceStatus=` in dev/e2e builds shows the others). */
import type { lifecycleApi } from '../../contract/index.ts';
import { logParamsOf } from '../backend.ts';
import type { MockFeature } from './context.ts';

export const createLifecycleMock: MockFeature<typeof lifecycleApi> = (mock) => ({
  getServiceStatus: (params, ctx) => {
    const variants = mock.data.endpoints.getServiceStatus;
    return mock.query('getServiceStatus', undefined, logParamsOf(params), ctx, variants, (mode) =>
      mode === 'empty' ? variants.empty : variants.populated,
    );
  },
  // @gen:handlers
});
