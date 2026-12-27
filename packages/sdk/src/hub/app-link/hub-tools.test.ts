import { describe, expect, it } from 'vitest';
import {
  APP_LINK_API_VERSION,
  APP_LINK_CAPABILITIES,
  APP_LINK_HUB_TOOLS_OPS,
  agreedCapabilities,
  isAppLinkHubToolsOp,
  isAppLinkRemoteOp,
  parseHubApprovalState,
  parseHubToolCall,
  parseHubToolsList,
  parseHubToolsRequest,
  parseStagedBuild,
  parseStagedBuildState,
} from './index.ts';

const ORG = { id: 'biz_1', name: 'Home Lab' };
const HASH = 'a'.repeat(64);
const AT = '2026-11-23T12:00:00.000Z';

describe('hub API 2.3: the contract', () => {
  it('is 2.3 or later, with hubTools then stagedPublish after routing', () => {
    expect(APP_LINK_API_VERSION).toBe('2.12');
    const at = APP_LINK_CAPABILITIES.indexOf('routing');
    expect(APP_LINK_CAPABILITIES.slice(at + 1, at + 3)).toEqual(['hubTools', 'stagedPublish']);
  });

  it('a 2.2 peer agrees neither (the handshake intersection), a 2.3 one both', () => {
    const ours = APP_LINK_CAPABILITIES;
    const twoTwo = ours.filter((cap) => cap !== 'hubTools' && cap !== 'stagedPublish');
    expect(agreedCapabilities(ours, twoTwo)).not.toContain('hubTools');
    expect(agreedCapabilities(ours, twoTwo)).not.toContain('stagedPublish');
    expect(agreedCapabilities(ours, ours)).toEqual(expect.arrayContaining(['hubTools', 'stagedPublish']));
  });

  it('its down ops are its own, never the remote’s', () => {
    for (const op of APP_LINK_HUB_TOOLS_OPS) {
      expect(isAppLinkHubToolsOp(op)).toBe(true);
      expect(isAppLinkRemoteOp(op)).toBe(false);
    }
    expect(isAppLinkHubToolsOp('api.call')).toBe(false);
  });
});

describe('the app reads the hub’s answers strictly', () => {
  it('a list keeps tools and drops what is not one', () => {
    const answer = parseHubToolsList({
      organization: ORG,
      organizations: [ORG, { id: 'bad id!', name: 'x' }],
      writesAllowed: true,
      tools: [
        { name: 'search_tasks', description: 'Finds tasks.', kind: 'read', area: null },
        { name: 'propose_task_changes', description: 'Changes tasks.', kind: 'write', area: 'tasks' },
        { name: 'x', kind: 'delete' },
      ],
      unknown: ['nope'],
    });
    expect(answer?.tools.map((tool) => tool.name)).toEqual(['search_tasks', 'propose_task_changes']);
    expect(answer?.organizations).toEqual([ORG]);
    expect(answer?.writesAllowed).toBe(true);
    // Negative control: no organization is not an answer.
    expect(parseHubToolsList({ tools: [] })).toBeNull();
  });

  it('a pending call carries its approval, bound to the preview hash', () => {
    const pending = parseHubToolCall({
      state: 'pending',
      tool: 'propose_task_changes',
      organization: ORG,
      approval: {
        approvalId: 'appr_1',
        tool: 'propose_task_changes',
        area: 'tasks',
        title: 'Change 2 tasks',
        previewText: 'tasks: 2',
        preview: { tasks: 2 },
        previewHash: HASH,
        organization: ORG,
        createdAt: AT,
        expiresAt: AT,
        approveUrl: 'https://hub.example/mcp/approve/appr_1',
      },
    });
    expect(pending?.state).toBe('pending');
    // A hash that is not sha-256 hex is not an approval the card could bind.
    expect(
      parseHubToolCall({
        state: 'pending',
        tool: 't',
        organization: ORG,
        approval: { approvalId: 'a', previewHash: 'short', organization: ORG, createdAt: AT, expiresAt: AT },
      }),
    ).toBeNull();
  });

  it('a refusal names a known reason; an unknown one is not read', () => {
    expect(parseHubToolCall({ state: 'refused', tool: 't', reason: 'writes-off', message: 'off' })?.state).toBe(
      'refused',
    );
    expect(parseHubToolCall({ state: 'refused', tool: 't', reason: 'whatever', message: '' })).toBeNull();
  });

  it('approval states and staged builds are read field by field', () => {
    expect(parseHubApprovalState({ approvalId: 'a1', outcome: 'approved', decidedVia: 'app', ok: true })).toEqual({
      approvalId: 'a1',
      outcome: 'approved',
      decidedVia: 'app',
      decidedAt: null,
      ok: true,
      result: null,
      truncated: false,
    });
    expect(parseHubApprovalState({ approvalId: 'a1', outcome: 'done' })).toBeNull();
    const staged = {
      publishId: 'pub_1',
      state: 'staged',
      title: 'Demo',
      organization: ORG,
      files: 3,
      unpackedBytes: 100,
      zipBytes: 60,
      zipSha256: 'abcdefghijklmnopqrstuvwxyz012345678901234',
      replaces: null,
      stagedAt: AT,
      expiresAt: AT,
    };
    expect(parseStagedBuild(staged)?.files).toBe(3);
    expect(parseStagedBuild({ ...staged, state: 'published' })).toBeNull();
    expect(parseStagedBuildState({ publishId: 'pub_1', state: 'published', decidedVia: 'hub' })?.state).toBe(
      'published',
    );
  });

  it('the two down ops are taken only in their exact shape', () => {
    expect(
      parseHubToolsRequest({ op: 'hubTools.decided', approval: { approvalId: 'a1', outcome: 'rejected' } })?.op,
    ).toBe('hubTools.decided');
    expect(
      parseHubToolsRequest({ op: 'builds.stagedDecided', staged: { publishId: 'p1', state: 'expired' } })?.op,
    ).toBe('builds.stagedDecided');
    expect(
      parseHubToolsRequest({ op: 'hubTools.decided', approval: { approvalId: 'a1', outcome: 'rejected' }, extra: 1 }),
    ).toBeNull();
    expect(parseHubToolsRequest({ op: 'api.call' })).toBeNull();
  });
});
