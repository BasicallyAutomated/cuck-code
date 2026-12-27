/**
 * The people's mock fragment (src/api/contract/directory.ts): serves src/mocks/directory.mock.ts and keeps each change.
 * It acts as the owner, an admin: every change is allowed but the engine's fixed refusals (an email taken; the owner
 * disabled or demoted). Passwords are taken and forgotten.
 */
import type { DirectoryPerson, SignInMethods, directoryApi } from '../../contract/index.ts';
import {
  createDirectoryMocks,
  DIRECTORY_ERRORS,
  DIRECTORY_PEOPLE,
  MY_SIGN_IN_METHODS,
} from '../../../mocks/directory.mock.ts';
import { ApiFailure } from '../../errors.ts';
import type { MockFeature, MockFragment } from './context.ts';

export const createDirectoryMock: MockFeature<typeof directoryApi> = (mock) => {
  const data = mock.data.endpoints;
  const people = new Map<string, DirectoryPerson>(DIRECTORY_PEOPLE.map((person) => [person.id, person]));
  let methods: SignInMethods = MY_SIGN_IN_METHODS;
  const personOr404 = (userId: string): DirectoryPerson => {
    const person = people.get(userId);
    if (person === undefined) throw new ApiFailure(DIRECTORY_ERRORS.noPerson.error);
    return person;
  };
  return {
    listPeople: (_params, ctx) =>
      mock.query('listPeople', undefined, null, ctx, data.listPeople, (mode) =>
        mode === 'empty' ? data.listPeople.empty : { people: [...people.values()] },
      ),
    createPerson: ({ body }, ctx) =>
      mock.mutation('createPerson', null, ctx, data.createPerson, () => {
        const email = body.email.trim().toLowerCase();
        if ([...people.values()].some((person) => person.email.toLowerCase() === email)) {
          throw new ApiFailure(DIRECTORY_ERRORS.emailTaken.error);
        }
        const person: DirectoryPerson = {
          id: mock.newId(),
          displayName: body.displayName.trim(),
          email: body.email.trim(),
          admin: body.admin ?? false,
          disabled: false,
          owner: false,
          createdAt: mock.iso(),
        };
        people.set(person.id, person);
        return person;
      }),
    updatePerson: ({ path, body }, ctx) =>
      mock.mutation('updatePerson', null, ctx, data.updatePerson, () => {
        const person = personOr404(path.userId);
        if (person.owner && (body.disabled === true || body.admin === false)) {
          throw new ApiFailure(DIRECTORY_ERRORS.owner.error);
        }
        const next: DirectoryPerson = {
          ...person,
          ...(body.disabled === undefined ? {} : { disabled: body.disabled }),
          ...(body.admin === undefined ? {} : { admin: body.admin }),
          ...(body.displayName === undefined ? {} : { displayName: body.displayName.trim() }),
        };
        people.set(next.id, next);
        return next;
      }),
    resetPersonPassword: ({ path }, ctx) =>
      mock.mutation('resetPersonPassword', null, ctx, data.resetPersonPassword, () => {
        personOr404(path.userId);
        return data.resetPersonPassword.success;
      }),
    changeOwnPassword: (_params, ctx) =>
      mock.mutation('changeOwnPassword', null, ctx, data.changeOwnPassword, () => data.changeOwnPassword.success),
    getMySignInMethods: (_params, ctx) =>
      mock.query('getMySignInMethods', undefined, null, ctx, data.getMySignInMethods, (mode) =>
        mode === 'empty' ? data.getMySignInMethods.empty : methods,
      ),
    unlinkMyAutohub: ({ path }, ctx) =>
      mock.mutation('unlinkMyAutohub', null, ctx, data.unlinkMyAutohub, () => {
        // The engine's rule: never the last way in.
        const left = methods.autohub.filter((link) => link.linkId !== path.linkId);
        if (!methods.password && left.length === 0) throw new ApiFailure(data.unlinkMyAutohub.error.error);
        methods = { ...methods, autohub: left };
        return methods;
      }),
    // @gen:handlers
  };
};

/** The people's fragment for the mock backend's table (./fragments.ts): loaded on its first request. */
export const directoryMockFragment: MockFragment<typeof directoryApi> = {
  data: createDirectoryMocks,
  handlers: createDirectoryMock,
};
