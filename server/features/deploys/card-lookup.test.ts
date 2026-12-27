/** check_approval's deploy-card lookup: the id request_deploy returned finds the card, for its own session only. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testServer, type TestServer } from '../../test/harness.ts';
import { localPrincipal } from '../auth/local.ts';
import { approvalsDb } from '../approvals/repo.ts';
import { createApproval, viewerOf } from '../approvals/service.ts';
import { findDeployCardApproval } from './card-lookup.ts';

describe('finding a deploy card by the id request_deploy returned', () => {
  let t: TestServer;
  let rowId: string;
  beforeAll(async () => {
    t = await testServer();
    const services = t.built.services;
    const viewer = viewerOf(await localPrincipal(services.db, services.now()));
    const created = await createApproval(
      approvalsDb(services.db),
      services,
      viewer,
      {
        tool: 'request_deploy',
        title: 'Deploy v2 to cuck',
        args: { targetId: 'cuck' },
        preview: { kind: 'deploy', data: { targetId: 'cuck', version: 'v2', reversible: true, why: 'x' } },
        risk: 'high',
        source: 'agent',
        requester: { kind: 'agent', id: 'session:s-1', name: 'Your agent', ownerId: viewer.userId },
        actions: [
          { id: 'approve', effect: 'approve', label: 'Deploy' },
          { id: 'reject', effect: 'reject', label: 'Decline' },
        ],
        meta: { sessionId: 's-1', deployCard: 'deploy-1f0c9b7e-0000-4000-8000-000000000001', personOnly: true },
      },
      '127.0.0.1',
    );
    rowId = created.approval.id;
  });
  afterAll(async () => t.close());

  it('finds it with or without the deploy- prefix, for the session that filed it', async () => {
    const db = t.built.services.db;
    const withPrefix = await findDeployCardApproval(db, 's-1', 'deploy-1f0c9b7e-0000-4000-8000-000000000001');
    expect(withPrefix?.id).toBe(rowId);
    const bare = await findDeployCardApproval(db, 's-1', '1f0c9b7e-0000-4000-8000-000000000001');
    expect(bare?.id).toBe(rowId);
  });

  it('finds nothing for another session, no session, or another card', async () => {
    const db = t.built.services.db;
    const id = 'deploy-1f0c9b7e-0000-4000-8000-000000000001';
    expect(await findDeployCardApproval(db, 's-2', id)).toBeNull();
    expect(await findDeployCardApproval(db, undefined, id)).toBeNull();
    expect(await findDeployCardApproval(db, 's-1', 'deploy-1f0c9b7e-0000-4000-8000-000000000002')).toBeNull();
  });
});
