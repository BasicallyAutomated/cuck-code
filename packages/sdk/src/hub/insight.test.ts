/**
 * The `insight` and `attention` payload parsers (P.15, C4d.2): what a hub's plugin reads off a delivered row. Each
 * measure round-trips; a linked row keeps its job and business, an unlinked one has neither; a deploy's change times
 * are checked (first change never after the deploy, null exactly when no commit was seen); anything malformed or of an
 * unknown version is refused, naming the first problem.
 */
import { describe, expect, it } from 'vitest';
import {
  HUB_ATTENTION_SCHEMA,
  HUB_INSIGHT_SCHEMA,
  HubActivityPayloadError,
  parseHubAttentionPayload,
  parseHubInsightPayload,
  type HubInsightPayload,
} from './insight.ts';
import { hubJobOfAnswer, hubJobsOf } from './app-link/hub-reads.ts';
import { HUB_SPEND_SCHEMA } from './spend.ts';

const head = {
  schema: HUB_INSIGHT_SCHEMA,
  version: 1,
  at: '2026-11-18T10:00:00.000Z',
  projectId: '6f0c2a1e-8b9d-4e3f-a1b2-c3d4e5f60718',
  sessionId: '7a1b2c3d-4e5f-4a6b-8c9d-0e1f2a3b4c5d',
  turnId: 'turn-1',
} as const;

const deploy = {
  ...head,
  measure: 'deploy',
  jobId: 'job-1',
  status: 'succeeded',
  targetId: 'prod',
  release: 'v1.2.0',
  failedChange: false,
  changes: {
    firstChangeAt: '2026-11-17T09:00:00.000Z',
    lastChangeAt: '2026-11-18T08:00:00.000Z',
    mergedAt: '2026-11-18T09:00:00.000Z',
    deployedAt: '2026-11-18T10:00:00.000Z',
    commits: 3,
  },
} as const;

describe('parseHubInsightPayload', () => {
  it('reads every measure back as written', () => {
    const rows: HubInsightPayload[] = [
      { ...head, measure: 'tool-call', tool: 'read_file', ok: true, decision: 'read', durationMs: 12, failure: null },
      {
        ...head,
        measure: 'test-run',
        via: 'test-job',
        outcome: 'failed',
        exitCode: null,
        jobId: 'tj-1',
        total: 10,
        passed: 9,
        failed: 1,
      },
      { ...head, measure: 'review-wait', approvalId: 'a-1', waitedMs: 5000, outcome: 'approved' },
      { ...head, measure: 'assist-edit', tool: 'edit_file', accepted: false, decision: 'person' },
      deploy,
    ];
    for (const row of rows) expect(parseHubInsightPayload(JSON.parse(JSON.stringify(row)))).toEqual(row);
  });

  it('keeps a linked row’s job and business; an unlinked row has neither', () => {
    const linked = parseHubInsightPayload({ ...deploy, launchSiteJobId: 'ls-job-7', hubBusinessId: 'biz-1' });
    expect(linked).toMatchObject({ launchSiteJobId: 'ls-job-7', hubBusinessId: 'biz-1' });
    const unlinked = parseHubInsightPayload(deploy);
    expect('launchSiteJobId' in unlinked || 'hubBusinessId' in unlinked).toBe(false);
    expect(() => parseHubInsightPayload({ ...deploy, launchSiteJobId: 'ls-job-7' })).toThrow(/come together/);
  });

  it('a deploy row from before C4d.2 (no change times) is still v1', () => {
    const { changes: _changes, ...old } = deploy;
    expect(parseHubInsightPayload(old)).not.toHaveProperty('changes');
  });

  it('checks the change times', () => {
    const bad = (changes: Readonly<Record<string, unknown>>) =>
      parseHubInsightPayload({ ...deploy, changes: { ...deploy.changes, ...changes } });
    expect(() => bad({ firstChangeAt: '2026-11-19T00:00:00.000Z' })).toThrow(/after changes.deployedAt/);
    expect(() => bad({ firstChangeAt: null })).toThrow(/exactly when no commit/);
    expect(() => bad({ commits: 0 })).toThrow(/exactly when no commit/);
    expect(() => bad({ deployedAt: '2026-11-18 10:00' })).toThrow(/ISO time/);
    expect(() => bad({ commits: -1 })).toThrow(HubActivityPayloadError);
    expect(bad({ firstChangeAt: null, lastChangeAt: null, mergedAt: null, commits: 0 })).toMatchObject({
      changes: { commits: 0, firstChangeAt: null },
    });
  });

  it('refuses the wrong schema, an unknown version, a time without its offset and an unknown measure', () => {
    expect(() => parseHubInsightPayload({ ...deploy, schema: HUB_SPEND_SCHEMA })).toThrow(/schema/);
    expect(() => parseHubInsightPayload({ ...deploy, version: 2 })).toThrow(/version 2/);
    expect(() => parseHubInsightPayload({ ...deploy, at: '2026-11-18T10:00:00' })).toThrow(/ISO time/);
    expect(() => parseHubInsightPayload({ ...deploy, measure: 'commit' })).toThrow(/measure/);
    expect(() => parseHubInsightPayload(null)).toThrow(HubActivityPayloadError);
    expect(() => parseHubInsightPayload({ ...head, measure: 'tool-call', tool: 'x', ok: 'yes' })).toThrow(/ok/);
  });
});

describe('parseHubAttentionPayload', () => {
  const item = {
    schema: HUB_ATTENTION_SCHEMA,
    version: 1,
    category: 'approval',
    title: 'Run the migration?',
    body: 'The agent asks to run a command.',
    ref: { kind: 'approval', id: 'a-1' },
    notificationId: null,
    at: '2026-11-18T10:00:00.000Z',
  } as const;

  it('reads an item back, and refuses an unknown category or version', () => {
    expect(parseHubAttentionPayload(item)).toEqual(item);
    expect(() => parseHubAttentionPayload({ ...item, category: 'gossip' })).toThrow(/category/);
    expect(() => parseHubAttentionPayload({ ...item, version: 3 })).toThrow(/version 3/);
    expect(() => parseHubAttentionPayload({ ...item, body: 'x'.repeat(501) })).toThrow(/body/);
  });
});

describe('the picker’s hub answers (hub-reads)', () => {
  it('keeps jobs only, and reads a job-of answer strictly', () => {
    const job = { id: 'job-1', businessId: 'biz-1', businessName: 'Northwind', title: 'Portal', code: 'SW-1' };
    expect(hubJobsOf({ jobs: [job, { id: '../x' }, 7] })).toHaveLength(1);
    expect(hubJobsOf(null)).toEqual([]);
    expect(hubJobOfAnswer({ linked: false })).toEqual({ linked: false });
    expect(hubJobOfAnswer({ linked: true, withheld: 'launchsite.projects.view' })).toEqual({
      linked: true,
      withheld: 'launchsite.projects.view',
    });
    expect(hubJobOfAnswer({ linked: true, frozen: true, job })).toMatchObject({ linked: true, frozen: true });
    expect(hubJobOfAnswer({ linked: true, job: { id: 'bad id' } })).toEqual({ linked: false });
  });
});
