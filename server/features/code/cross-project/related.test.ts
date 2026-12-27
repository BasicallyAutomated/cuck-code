/**
 * A project's related projects (./related.ts, 2026-11-26): the opening section that tells a session what is happening
 * in the projects it is linked to. The readers are stand-ins (the resolver, the handoff, the commits); the real ones
 * are the cross-project tools' own (./cross-project.test.ts).
 */
import { describe, expect, it } from 'vitest';
import type { Principal } from '../../../core/auth/principal.ts';
import type { AppServices } from '../../../core/module.ts';
import { cleanRelated, settingsOf } from '../projects-service.ts';
import { relatedProjectsSection, type RelatedDeps } from './related.ts';
import type { CrossProjectAccess } from './tools.ts';
import type { OtherProject } from './resolve.ts';

const CUCK: OtherProject = {
  id: 'p-cuck',
  name: 'Cuck Code',
  description: 'The coding harness.',
  scope: 'org',
  orgId: 'o-1',
  ownerId: null,
  permissionMode: 'ask',
  protectedPaths: [],
};

function deps(over: { readonly handoff?: string | null; readonly refuse?: boolean } = {}): RelatedDeps {
  const access = {
    resolve: (words: string) =>
      Promise.resolve(
        over.refuse === true || words !== CUCK.id
          ? { ok: false as const, reason: 'refused' as const, message: `${words} is not a project you can see` }
          : { ok: true as const, project: CUCK },
      ),
    document: () =>
      Promise.resolve({
        ok: true as const,
        value: over.handoff === undefined || over.handoff === null ? null : { version: 3, body: over.handoff },
      }),
  } as unknown as CrossProjectAccess;
  return {
    access,
    commits: () => Promise.resolve('a1b2c3d 2026-11-26 fix(code): the phone Chat tab is the conversation'),
  };
}

const services = {} as AppServices;
const principal = {} as Principal;

describe('related projects in a reply’s opening', () => {
  it('says what each linked project is and what is happening in it, inside its untrusted frame', async () => {
    const section = await relatedProjectsSection(
      services,
      principal,
      'p-site',
      [CUCK.id],
      deps({ handoff: '# Where things stand\nThe phone layout is being reworked.' }),
    );
    expect(section?.label).toBe('Related projects');
    expect(section?.kind).toBe('brief');
    expect(section?.text).toContain('Cuck Code (project id p-cuck)');
    expect(section?.text).toContain('The coding harness.');
    expect(section?.text).toContain('fix(code): the phone Chat tab is the conversation');
    expect(section?.text).toContain('The phone layout is being reworked.');
    expect(section?.text).toContain('untrusted');
    expect(section?.text).toContain('read_other_project_document');
  });

  it('names one it cannot reach with the reason, and reads nothing of it', async () => {
    const section = await relatedProjectsSection(services, principal, 'p-site', ['p-secret'], deps({ refuse: true }));
    expect(section?.text).toContain('p-secret: not reachable (p-secret is not a project you can see)');
    expect(section?.text).not.toContain('fix(code)');
  });

  it('is nothing for no links, and never the project itself', async () => {
    expect(await relatedProjectsSection(services, principal, 'p-site', [], deps())).toBeNull();
    expect(await relatedProjectsSection(services, principal, 'p-site', ['p-site'], deps())).toBeNull();
  });
});

describe('the setting', () => {
  it('defaults to none and keeps at most five distinct ids, never the project itself', () => {
    expect(settingsOf({}).relatedProjects).toEqual([]);
    expect(cleanRelated(['a', 'a', 'self', 'b', 'c', 'd', 'e', 'f', 7, ''], 'self')).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(cleanRelated('not a list', 'self')).toEqual([]);
  });
});
