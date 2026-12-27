/**
 * The Code tab's home (src/api/contract/code-home.ts): the person's folders of projects (./groups.ts), what each
 * project card says at a glance (./activity.ts) and the pins of every kind (./pins.ts). Its tables
 * (./migrations/0001) reference the code projects' and the people's, so it comes after the code projects module.
 */
import {
  codePinListStrictSchema,
  codePinStateSchema,
  codeProjectActivityListSchema,
  codeProjectGroupListSchema,
  codeProjectGroupSchema,
  createCodeProjectGroupRequestSchema,
  placeCodeProjectRequestSchema,
  setCodePinRequestSchema,
  updateCodeProjectGroupRequestSchema,
} from '../../../src/api/worker/http/code-home.ts';
import { signedIn } from '../../core/http/routes.ts';
import { defineModule } from '../../core/module.ts';
import { listActivity } from './activity.ts';
import { createGroup, deleteGroup, listGroups, placeProject, renameGroup } from './groups.ts';
import { listPins, setPin } from './pins.ts';

export const codeHomeModule = defineModule({
  id: 'code-home',
  migrations: new URL('./migrations/', import.meta.url),
  routes(routes, services) {
    routes.add('listCodeProjectGroups', { response: codeProjectGroupListSchema }, ({ ctx }) =>
      listGroups(ctx.db, signedIn(ctx)),
    );
    routes.add(
      'createCodeProjectGroup',
      { body: createCodeProjectGroupRequestSchema, response: codeProjectGroupSchema },
      ({ body, ctx }) => createGroup(ctx.db, services, signedIn(ctx), body),
    );
    routes.add(
      'updateCodeProjectGroup',
      { body: updateCodeProjectGroupRequestSchema, response: codeProjectGroupSchema },
      ({ path, body, ctx }) => renameGroup(ctx.db, services, signedIn(ctx), path.groupId, body.name),
    );
    routes.add('deleteCodeProjectGroup', { response: codeProjectGroupListSchema }, ({ path, ctx }) =>
      deleteGroup(ctx.db, signedIn(ctx), path.groupId),
    );
    routes.add(
      'placeCodeProject',
      { body: placeCodeProjectRequestSchema, response: codeProjectGroupListSchema },
      ({ path, body, ctx }) => placeProject(ctx.db, services, signedIn(ctx), path.projectId, body.groupId),
    );
    routes.add('listCodeProjectActivity', { response: codeProjectActivityListSchema }, ({ ctx }) =>
      listActivity(ctx.db, services, signedIn(ctx)),
    );
    // The server answers through the STRICT pin list: a pin it cannot describe is a bug of its own (the client's list
    // is the tolerant one, src/api/worker/http/code-home.ts).
    routes.add('listCodePins', { response: codePinListStrictSchema }, ({ ctx }) =>
      listPins(ctx.db, services, signedIn(ctx)),
    );
    routes.add('setCodePin', { body: setCodePinRequestSchema, response: codePinStateSchema }, ({ body, ctx }) =>
      setPin(ctx.db, services, signedIn(ctx), body),
    );
  },
});
