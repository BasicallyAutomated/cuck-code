/**
 * A coding project's members' mock fragment: serves src/mocks/project-members.mock.ts and keeps each change, so the
 * list reads it back. Only the code mock's sample project exists (any other id is `not_found`, as on the server); an
 * address or an id the mock has no account for is `not_found`. The people to pick are its accounts not yet members.
 */
import type { CodeProjectMember, projectMembersApi } from '../../contract/index.ts';
import { codeApi } from '../../contract/code.ts';
import {
  memberAccountOf,
  PROJECT_MEMBER_ERRORS,
  SHAREABLE_PEOPLE,
  createProjectMembersMocks,
} from '../../../mocks/project-members.mock.ts';
import { ApiFailure } from '../../errors.ts';
import type { MockFeature, MockFragment } from './context.ts';

export const createProjectMembersMock: MockFeature<typeof projectMembersApi> = (mock) => {
  const data = mock.data.endpoints;
  const lists = new Map<string, readonly CodeProjectMember[]>();
  const membersOf = (projectId: string, mode: 'serve' | 'empty' = 'serve'): readonly CodeProjectMember[] => {
    mock.code?.requireProject(projectId);
    return (
      lists.get(projectId) ??
      (mode === 'empty' ? data.listCodeProjectMembers.empty : data.listCodeProjectMembers.populated).members
    );
  };
  const answer = (projectId: string, members: readonly CodeProjectMember[]) => ({
    ...data.listCodeProjectMembers.populated,
    projectId,
    members,
  });
  return {
    listCodeProjectMembers: ({ path }, ctx) =>
      mock.query('listCodeProjectMembers', path.projectId, null, ctx, data.listCodeProjectMembers, (mode) =>
        answer(path.projectId, membersOf(path.projectId, mode)),
      ),
    addCodeProjectMember: ({ path, body }, ctx) =>
      mock.mutation('addCodeProjectMember', null, ctx, data.addCodeProjectMember, () => {
        const before = membersOf(path.projectId);
        const account = memberAccountOf(body);
        if (account === undefined) throw new ApiFailure(PROJECT_MEMBER_ERRORS.noAccount.error);
        const next = before.some((member) => member.userId === account.userId)
          ? before
          : [...before, { userId: account.userId, displayName: account.displayName, addedAt: mock.iso() }];
        lists.set(path.projectId, next);
        return answer(path.projectId, next);
      }),
    removeCodeProjectMember: ({ path }, ctx) =>
      mock.mutation('removeCodeProjectMember', null, ctx, data.removeCodeProjectMember, () => {
        // Like the server: removing someone who is not a member changes nothing and succeeds.
        const before = membersOf(path.projectId);
        lists.set(
          path.projectId,
          before.filter((member) => member.userId !== path.userId),
        );
        return null;
      }),
    listShareablePeople: ({ path }, ctx) =>
      mock.query('listShareablePeople', path.projectId, null, ctx, data.listShareablePeople, (mode) => {
        if (mode === 'empty') return { ...data.listShareablePeople.empty, projectId: path.projectId };
        const members = membersOf(path.projectId);
        return {
          projectId: path.projectId,
          people: SHAREABLE_PEOPLE.filter((person) => !members.some((member) => member.userId === person.userId)),
        };
      }),
    // @gen:handlers
  };
};

export const projectMembersMockFragment: MockFragment<typeof projectMembersApi> = {
  needs: [codeApi],
  data: createProjectMembersMocks,
  handlers: createProjectMembersMock,
};
