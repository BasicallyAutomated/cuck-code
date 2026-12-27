/**
 * The session says whether its person is one of this app's admins (accounts phase 2f: the app offers Settings ›
 * People and "New organization" on it; every such request is still checked by the engine). The first person always
 * is; anyone else when `server_admins` lists them; nobody else. The answer passes the session's own schema.
 */
import { describe, expect, it } from 'vitest';
import { sessionSchema } from '../../../src/api/worker/http/auth.ts';
import { LOCAL_ORG_ID, LOCAL_SESSION_ID, LOCAL_USER_ID, type Principal } from '../../core/auth/principal.ts';
import { localSession } from './local.ts';

const NOW = new Date('2026-12-03T09:00:00.000Z');

const principal = (userId: string, admin?: boolean): Principal => ({
  userId,
  sessionId: LOCAL_SESSION_ID,
  email: `${userId}@example.com`,
  displayName: 'Someone',
  emailVerified: true,
  reauthAt: NOW,
  org: { id: LOCAL_ORG_ID, roleId: 'owner', permissions: new Set<string>() },
  server: { permissions: new Set(), ...(admin === undefined ? {} : { admin }) },
});

describe('the session’s admin', () => {
  it('the first person is always one of this app’s admins', () => {
    expect(localSession(principal(LOCAL_USER_ID), NOW).user.admin).toBe(true);
  });

  it('anyone else when the admins list them, and nobody else', () => {
    expect(localSession(principal('someone-else', true), NOW).user.admin).toBe(true);
    expect(localSession(principal('someone-else', false), NOW).user.admin).toBe(false);
    expect(localSession(principal('someone-else'), NOW).user.admin).toBe(false);
  });

  it('passes the session’s schema with it', () => {
    const session = localSession(principal('someone-else', true), NOW);
    expect(sessionSchema.parse(session)).toEqual(session);
  });
});
