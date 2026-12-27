/**
 * The import report's live parts, read when the report is: "From Claude Code" (CodeImportReport.fromClaude), the
 * project's newest transfer from Claude Code, read from the transfer module's table when that module runs in this
 * build (else the field is left out, as an engine without the transfer answers); and the project's areas
 * (CodeImportReport.areas), the suggestions the import saved for the person to confirm, as they stand now.
 */
import type { Kysely } from 'kysely';
import type { CodeImportReport } from '../../../../src/api/contract/index.ts';
import type { CoreTables } from '../../../core/db/database.ts';
import type { AppServices } from '../../../core/module.ts';
import { moduleRuns } from '../../../core/running-modules.ts';
import { fromClaudeOf } from '../../claude-transfer/repo.ts';
import { projectsDb } from '../../code/projects-repo.ts';

async function withAreas(db: Kysely<CoreTables>, report: CodeImportReport): Promise<CodeImportReport> {
  if (report.projectId === null) return report;
  const areas = await projectsDb(db)
    .selectFrom('code_project_areas')
    .select(['path', 'name', 'kind', 'status'])
    .where('project_id', '=', report.projectId)
    .where('promoted_project_id', 'is', null)
    .orderBy('path')
    .execute();
  return areas.length === 0 ? report : { ...report, areas };
}

export async function withFromClaude(
  db: Kysely<CoreTables>,
  services: AppServices,
  report: CodeImportReport,
): Promise<CodeImportReport> {
  const withArea = await withAreas(db, report);
  if (!moduleRuns(services, 'claude-transfer')) return withArea;
  return { ...withArea, fromClaude: report.projectId === null ? null : await fromClaudeOf(db, report.projectId) };
}
