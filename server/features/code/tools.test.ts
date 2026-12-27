/** The code module answers a tool error with the API error the mock backend answers for it (one table each, equal). */
import { describe, expect, it } from 'vitest';
import { TOOL_TO_API } from '../../../src/api/worker/mock/code-workspace.ts';
import { TOOL_ERROR_CODES } from '../../../packages/tool-host/src/protocol/errors.ts';
import { TOOL_ERROR_TO_API } from './tools.ts';

describe('tool errors as API errors', () => {
  it('maps every tool error code exactly as the mock does', () => {
    expect(Object.keys(TOOL_ERROR_TO_API).sort()).toEqual([...TOOL_ERROR_CODES].sort());
    expect(TOOL_ERROR_TO_API).toEqual(TOOL_TO_API);
  });
});
