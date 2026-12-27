/**
 * The registry's levels and the use rule (A5.3; server/features/mcp-servers/rules.ts): who writes which level, which
 * entries an allowlist may name, and whether a project may use an entry, by project scope. The mutants a proof
 * plants (`ignore-allowlist`, `no-org-fence`) are shown to change exactly the answers their checks look at.
 */
import { describe, expect, it } from 'vitest';
import {
  allowlistMayName,
  blockedFor,
  hostsOf,
  mayChange,
  mayWriteLevel,
  type EntryFacts,
  type WriteRights,
} from '../../../server/features/mcp-servers/rules.ts';
import type { ProjectPlace } from '../../../server/features/storage/root.ts';

const ME = 'user-me';
const OTHER = 'user-other';
const ORG = 'org-a';
const OTHER_ORG = 'org-b';

const hub: EntryFacts = { id: 'hub-1', level: 'hub', org_id: null, owner_id: null };
const orgEntry: EntryFacts = { id: 'org-1', level: 'org', org_id: ORG, owner_id: null };
const foreign: EntryFacts = { id: 'org-2', level: 'org', org_id: OTHER_ORG, owner_id: null };
const mine: EntryFacts = { id: 'mine-1', level: 'personal', org_id: null, owner_id: ME };
const theirs: EntryFacts = { id: 'theirs-1', level: 'personal', org_id: null, owner_id: OTHER };

const rights = (over: Partial<WriteRights> = {}): WriteRights => ({
  userId: ME,
  orgId: ORG,
  serverManage: false,
  orgManage: false,
  ...over,
});

const orgProject: ProjectPlace = { id: 'p-org', scope: 'org', orgId: ORG, ownerId: null };
const personalProject: ProjectPlace = { id: 'p-mine', scope: 'personal', orgId: null, ownerId: ME };
const serverProject: ProjectPlace = { id: 'p-server', scope: 'server', orgId: null, ownerId: null };

describe('writing the registry, by level', () => {
  it('hub needs server.manage; org needs org.manage in a current organisation; personal is anyone’s own', () => {
    expect(mayWriteLevel(rights(), 'hub')).toBe(false);
    expect(mayWriteLevel(rights({ serverManage: true }), 'hub')).toBe(true);
    expect(mayWriteLevel(rights(), 'org')).toBe(false);
    expect(mayWriteLevel(rights({ orgManage: true }), 'org')).toBe(true);
    expect(mayWriteLevel(rights({ orgManage: true, orgId: null }), 'org')).toBe(false);
    expect(mayWriteLevel(rights(), 'personal')).toBe(true);
  });

  it('changing: an org manager changes only their own organisation’s entries; a person only their own', () => {
    expect(mayChange(rights({ orgManage: true }), orgEntry)).toBe(true);
    expect(mayChange(rights({ orgManage: true }), foreign)).toBe(false);
    expect(mayChange(rights({ orgManage: true }), hub)).toBe(false);
    expect(mayChange(rights({ serverManage: true }), hub)).toBe(true);
    expect(mayChange(rights(), mine)).toBe(true);
    expect(mayChange(rights({ orgManage: true, serverManage: true }), theirs)).toBe(false);
  });

  it('an allowlist names hub entries and its own organisation’s, never a person’s or another organisation’s', () => {
    expect(allowlistMayName(hub, ORG)).toBe(true);
    expect(allowlistMayName(orgEntry, ORG)).toBe(true);
    expect(allowlistMayName(foreign, ORG)).toBe(false);
    expect(allowlistMayName(mine, ORG)).toBe(false);
  });
});

describe('using an entry in a project', () => {
  const allowed = new Set([hub.id, orgEntry.id, foreign.id]);

  it('an organisation project: only what its allowlist names, of the hub or its own organisation', () => {
    expect(blockedFor(hub, { place: orgProject, allowlist: allowed })).toBeNull();
    expect(blockedFor(orgEntry, { place: orgProject, allowlist: allowed })).toBeNull();
    expect(blockedFor(hub, { place: orgProject, allowlist: new Set() })).toBe('not-allowlisted');
    expect(blockedFor(foreign, { place: orgProject, allowlist: allowed })).toBe('not-this-level');
    expect(blockedFor(mine, { place: orgProject, allowlist: new Set([mine.id]) })).toBe('not-this-level');
  });

  it('a personal project: hub entries and the owner’s own; a server project: hub entries only', () => {
    expect(blockedFor(hub, { place: personalProject, allowlist: new Set() })).toBeNull();
    expect(blockedFor(mine, { place: personalProject, allowlist: new Set() })).toBeNull();
    expect(blockedFor(theirs, { place: personalProject, allowlist: new Set() })).toBe('not-this-level');
    expect(blockedFor(orgEntry, { place: personalProject, allowlist: allowed })).toBe('not-this-level');
    expect(blockedFor(hub, { place: serverProject, allowlist: new Set() })).toBeNull();
    expect(blockedFor(mine, { place: serverProject, allowlist: new Set() })).toBe('not-this-level');
  });

  it('the mutants change exactly what their checks look at', () => {
    expect(blockedFor(hub, { place: orgProject, allowlist: new Set() }, 'ignore-allowlist')).toBeNull();
    expect(blockedFor(foreign, { place: orgProject, allowlist: allowed }, 'no-org-fence')).toBeNull();
    // Neither opens a personal entry in an organisation project.
    expect(blockedFor(mine, { place: orgProject, allowlist: new Set() }, 'ignore-allowlist')).toBe('not-this-level');
  });

  it('the proxy’s hosts are the usable entries’ declared hosts, once each', () => {
    expect(hostsOf([{ hosts: ['a.example.com', '*.b.example.com'] }, { hosts: ['a.example.com'] }])).toEqual([
      'a.example.com',
      '*.b.example.com',
    ]);
  });
});
