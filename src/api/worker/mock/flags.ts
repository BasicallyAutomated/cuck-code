/** Remote flags' mock fragment: the populated answer (every flag's default) or a server that knows none. */
import type { flagsApi } from '../../contract/index.ts';
import type { MockFeature } from './context.ts';

export const createFlagsMock: MockFeature<typeof flagsApi> = (mock) => {
  const { getFlags } = mock.data.endpoints;
  return {
    getFlags: (_params, ctx) =>
      mock.query('getFlags', undefined, null, ctx, getFlags, (mode) =>
        mode === 'empty' ? getFlags.empty : getFlags.populated,
      ),
  };
};
