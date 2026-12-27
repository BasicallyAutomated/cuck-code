/** Answering a question an `askHuman()` step waits on (A4g.2): whoever may work in the project. Run again to go on. */
import type { Kysely } from 'kysely';
import type { AnswerCodeWorkflowRequest, CodeWorkflow } from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { HttpError, notFound } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import { workflowsDb } from './repo.ts';
import { projectFor, workflowRow, workflowView } from './service.ts';

export async function answerQuestion(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  projectId: string,
  workflowId: string,
  body: AnswerCodeWorkflowRequest,
): Promise<CodeWorkflow> {
  const project = await projectFor(db, services, principal, projectId, 'work');
  const wdb = workflowsDb(db);
  const row = await workflowRow(wdb, project.id, workflowId);
  const asked = await wdb
    .selectFrom('code_workflow_questions')
    .select(['choices', 'answer'])
    .where('workflow_id', '=', row.id)
    .where('step_key', '=', body.stepKey)
    .executeTakeFirst();
  if (asked?.answer !== null) throw notFound('A question waiting on that step');
  const choices = Array.isArray(asked.choices) ? (asked.choices as string[]) : [];
  if (choices.length > 0 && !choices.includes(body.answer)) {
    throw new HttpError('validation', 'The answer must be one of the question’s choices.');
  }
  await wdb
    .updateTable('code_workflow_questions')
    .set({ answer: body.answer, answered_by: principal.userId })
    .where('workflow_id', '=', row.id)
    .where('step_key', '=', body.stepKey)
    .execute();
  return workflowView(wdb, row.id);
}
