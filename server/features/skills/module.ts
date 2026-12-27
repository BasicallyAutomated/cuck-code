/**
 * Skills (A5.1, Claude Code parity; DESIGN § Additions 9): the project, organisation and personal skills library a
 * code session reads (`/name`, and `use_skill` by description). The rules: ./service.ts and ./rights.ts.
 *
 *   listCodeSkills    the project's, the organisation's (this one only) and the caller's own
 *   saveCodeSkill     a new skill, or the next version of the same name at its level
 *   importCodeSkill   a SKILL.md, read with the Agent Skills format's rules
 *   deleteCodeSkill   one the caller may write
 *
 * Proof: ./verify-skills.test.ts (scripts/verify/skills.ts), each check with a caught mutant.
 */
import {
  codeSkillListSchema,
  codeSkillSchema,
  extensionGoneSchema,
  importCodeSkillRequestSchema,
  saveCodeSkillRequestSchema,
} from '../../../src/api/worker/http/extensions.ts';
import { signedIn } from '../../core/http/routes.ts';
import { defineModule } from '../../core/module.ts';
import { deleteSkill, importSkill, listSkills, saveSkill } from './service.ts';
import { localRoutes } from '../../core/http/local-routes.ts';

const writeLimit = { bucket: 'code.skills.write', limit: 120, windowSeconds: 3600 } as const;

export const skillsModule = defineModule({
  id: 'skills',
  migrations: new URL('./migrations/', import.meta.url),
  routes(base, services) {
    // Local mode: on the system handle (server/core/http/local-routes.ts).
    const routes = localRoutes(base, services);
    routes.add('listCodeSkills', { response: codeSkillListSchema }, ({ path, ctx }) =>
      listSkills(ctx.db, services, signedIn(ctx), path.projectId),
    );
    routes.add(
      'saveCodeSkill',
      { body: saveCodeSkillRequestSchema, response: codeSkillSchema, rateLimit: writeLimit },
      ({ path, body, ctx }) => saveSkill(ctx.db, services, signedIn(ctx), path.projectId, body),
    );
    routes.add(
      'importCodeSkill',
      { body: importCodeSkillRequestSchema, response: codeSkillSchema, rateLimit: writeLimit },
      ({ path, body, ctx }) => importSkill(ctx.db, services, signedIn(ctx), path.projectId, body.level, body.skillMd),
    );
    routes.add('deleteCodeSkill', { response: extensionGoneSchema, rateLimit: writeLimit }, ({ path, ctx }) =>
      deleteSkill(ctx.db, services, signedIn(ctx), path.projectId, path.skillId),
    );
  },
});
