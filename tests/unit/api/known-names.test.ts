import { describe, expect, it } from 'vitest';
import { appLinkStatusSchema } from '../../../src/api/worker/http/app-link.ts';

const status = (capabilities: readonly string[]) => ({
  state: 'connected',
  problem: null,
  hub: null,
  pairedAt: null,
  lastContactAt: null,
  capabilities,
  pendingRows: 0,
  visibleProjects: 0,
  handedOffWork: { running: 0, reporting: 0, reported: 0 },
  apiVersion: '2.2',
});

describe('an answer naming features this build does not know', () => {
  it('keeps the known ones and drops the rest instead of refusing the answer', () => {
    const parsed = appLinkStatusSchema.safeParse(status(['projects', 'someFutureCapability', 'api']));
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.capabilities).toEqual(['projects', 'api']);
  });
});
