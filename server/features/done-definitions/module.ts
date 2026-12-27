/**
 * A project's definition of done (A2b.3, A2b.4; DESIGN § Long-horizon › Additions 3, § The supervisor, § Project
 * initialization). The rules: ./service.ts; the verifier a session's host builds: ./verifier.ts.
 *
 *   getCodeDoneDefinition      the current definition, its versions, the `/init` draft and recent verdicts (whoever
 *                              can see the project)
 *   updateCodeDoneDefinition   a new version (whoever may work in it; `conflict` on a stale base version)
 *   proposeCodeDoneDefinition  a draft from the commands `/init` proved
 *   accept/dropCodeDoneProposal   the draft becomes the next version, or goes
 *
 *   ./migrations/  the tables      ./proposal.ts  /init's draft      ./runner.ts  commands through test jobs
 *
 * Removing it: delete this folder and its line in server/features/index.ts.
 */
import {
  codeDoneViewSchema,
  proposeCodeDoneRequestSchema,
  updateCodeDoneRequestSchema,
} from '../../../src/api/worker/http/done-definitions.ts';
import { signedIn } from '../../core/http/routes.ts';
import { defineModule } from '../../core/module.ts';
import { decideProposal, doneView, proposeDone, saveDone } from './service.ts';

export const doneDefinitionsModule = defineModule({
  id: 'done-definitions',
  migrations: new URL('./migrations/', import.meta.url),
  routes(routes) {
    routes.add('getCodeDoneDefinition', { response: codeDoneViewSchema }, ({ path, ctx }) =>
      doneView(ctx.db, ctx.services, signedIn(ctx), path.projectId),
    );
    routes.add(
      'updateCodeDoneDefinition',
      { body: updateCodeDoneRequestSchema, response: codeDoneViewSchema },
      ({ path, body, ctx }) => saveDone(ctx.db, ctx.services, signedIn(ctx), path.projectId, body),
    );
    routes.add(
      'proposeCodeDoneDefinition',
      { body: proposeCodeDoneRequestSchema, response: codeDoneViewSchema },
      ({ path, body, ctx }) => proposeDone(ctx.db, ctx.services, signedIn(ctx), path.projectId, body.commands),
    );
    routes.add('acceptCodeDoneProposal', { response: codeDoneViewSchema }, ({ path, ctx }) =>
      decideProposal(ctx.db, ctx.services, signedIn(ctx), path.projectId, 'accept'),
    );
    routes.add('dropCodeDoneProposal', { response: codeDoneViewSchema }, ({ path, ctx }) =>
      decideProposal(ctx.db, ctx.services, signedIn(ctx), path.projectId, 'drop'),
    );
  },
});
