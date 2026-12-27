/**
 * The workflow library (A4g.11): one place people and agents FIND, REUSE, FORK and EDIT workflows.
 *
 *  - Search: the organisation's and the server's library entries, and a project's own workflows, by words in a name,
 *    a description or how it works (its summary and the steps it names).
 *  - Fork: a library entry, or a version of a workflow in a project the person can read, copied into a project they
 *    can work in as a new workflow. Its first version is the parent's script unchanged (with the parent's
 *    description, chain and placement), so the fork's history starts AT its parent; it records the parent
 *    (`forked_from`: kind, name, version, digest) and says why it was forked (a note is required).
 *  - Diff: a workflow's latest version against its parent (`parent`: the first version, which IS the parent's
 *    script) or against an earlier version, line by line (@cuckcode/agent-runtime/workflows › lineDiff).
 */
import { lineDiff } from '@cuckcode/agent-runtime/workflows';
import type { Kysely } from 'kysely';
import type {
  CodeWorkflow,
  CodeWorkflowDiff,
  CodeWorkflowLibraryQuery,
  CodeWorkflowLibrarySearch,
  CodeWorkflowParent,
  ForkCodeWorkflowRequest,
} from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { conflict, HttpError, notFound } from '../../core/errors.ts';
import { isUuid } from '../../core/ids.ts';
import type { AppServices } from '../../core/module.ts';
import { noteProblem } from './notes.ts';
import { workflowsDb } from './repo.ts';
import { shippedWorkflow } from './templates/build-program/index.ts';
import {
  chainOf,
  descriptionFlags,
  howOf,
  jsonOf,
  libraryEntries,
  projectFor,
  versionSource,
  workflowRow,
  workflowView,
} from './service.ts';

const matches = (words: readonly string[], ...texts: readonly string[]): boolean => {
  const haystack = texts.join('\n').toLowerCase();
  return words.every((word) => haystack.includes(word));
};

export async function searchLibrary(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  query: CodeWorkflowLibraryQuery,
): Promise<CodeWorkflowLibrarySearch> {
  const words = (query.q ?? '')
    .toLowerCase()
    .split(/\s+/)
    .filter((word) => word !== '')
    .slice(0, 12);
  const wdb = workflowsDb(db);
  const entries = (await libraryEntries(wdb, principal.org?.id ?? null)).filter((entry) => {
    const how = howOf(entry.how);
    return matches(
      words,
      entry.name,
      entry.description,
      how.summary,
      ...how.steps.map((step) => `${step.id} ${step.says}`),
    );
  });
  const workflows: CodeWorkflowLibrarySearch['workflows'][number][] = [];
  if (query.projectId !== undefined && query.projectId !== '') {
    const project = await projectFor(db, services, principal, query.projectId, 'read');
    const rows = await wdb
      .selectFrom('code_workflows as w')
      .innerJoin('code_workflow_versions as v', (join) =>
        join.onRef('v.workflow_id', '=', 'w.id').onRef('v.version', '=', 'w.latest_version'),
      )
      .select(['w.id', 'w.name', 'w.description', 'w.latest_version', 'w.forked_from', 'v.how'])
      .where('w.project_id', '=', project.id)
      .orderBy('w.name')
      .limit(500)
      .execute();
    for (const row of rows) {
      const how = howOf(row.how);
      if (
        !matches(words, row.name, row.description, how.summary, ...how.steps.map((step) => `${step.id} ${step.says}`))
      )
        continue;
      workflows.push({
        projectId: project.id,
        workflowId: row.id,
        name: row.name,
        description: row.description,
        latestVersion: row.latest_version,
        forkedFrom: jsonOf<CodeWorkflowParent | null>(row.forked_from, null),
      });
    }
  }
  return { entries, workflows };
}

interface ParentScript {
  readonly parent: CodeWorkflowParent;
  readonly source: string;
  readonly description: string;
  readonly how: unknown;
  readonly chain: unknown;
  readonly placement: string | null;
}

async function parentOf(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  from: ForkCodeWorkflowRequest['from'],
): Promise<ParentScript> {
  const wdb = workflowsDb(db);
  if (from.kind === 'library') {
    if (!isUuid(from.entryId)) throw notFound('That library entry');
    const visible = await libraryEntries(wdb, principal.org?.id ?? null);
    if (!visible.some((entry) => entry.id === from.entryId)) throw notFound('That library entry');
    const shipped = shippedWorkflow(from.entryId);
    if (shipped !== null)
      return {
        parent: {
          kind: 'library',
          name: shipped.name,
          version: shipped.version,
          sha: shipped.sha,
          libraryEntryId: shipped.id,
          projectId: null,
          workflowId: null,
        },
        source: shipped.source,
        description: shipped.description,
        how: shipped.how,
        chain: shipped.chain,
        placement: shipped.placement,
      };
    const row = await wdb
      .selectFrom('code_workflow_library')
      .selectAll()
      .where('id', '=', from.entryId)
      .executeTakeFirstOrThrow();
    return {
      parent: {
        kind: 'library',
        name: row.name,
        version: row.version,
        sha: row.sha,
        libraryEntryId: row.id,
        projectId: row.from_project_id,
        workflowId: row.from_workflow_id,
      },
      source: row.source,
      description: row.description,
      how: row.how,
      chain: row.chain,
      placement: row.placement,
    };
  }
  const project = await projectFor(db, services, principal, from.projectId, 'read');
  const row = await workflowRow(wdb, project.id, from.workflowId);
  const version = await versionSource(wdb, row.id, from.version);
  const extras = await wdb
    .selectFrom('code_workflow_versions')
    .select(['how', 'chain', 'placement'])
    .where('workflow_id', '=', row.id)
    .where('version', '=', version.version)
    .executeTakeFirstOrThrow();
  return {
    parent: {
      kind: 'workflow',
      name: row.name,
      version: version.version,
      sha: version.sha,
      libraryEntryId: null,
      projectId: project.id,
      workflowId: row.id,
    },
    source: version.source,
    description: row.description,
    how: extras.how,
    chain: extras.chain,
    placement: extras.placement,
  };
}

export async function forkWorkflow(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  projectId: string,
  body: ForkCodeWorkflowRequest,
): Promise<CodeWorkflow> {
  const project = await projectFor(db, services, principal, projectId, 'work');
  const problem = noteProblem(body.note);
  if (problem !== null) throw new HttpError('validation', problem);
  const found = await parentOf(db, services, principal, body.from);
  const wdb = workflowsDb(db);
  const clash = await wdb
    .selectFrom('code_workflows')
    .select('id')
    .where('project_id', '=', project.id)
    .where('name', '=', body.name)
    .executeTakeFirst();
  if (clash !== undefined) throw conflict(`This project already has a workflow called ${body.name}.`);
  const now = services.now();
  const how = howOf(found.how);
  const chain = chainOf(found.chain);
  // A placement policy is the project's own: a fork into another project keeps the name only if that project has it.
  const placement =
    found.placement !== null &&
    (await wdb
      .selectFrom('code_placement_policies')
      .select('name')
      .where('project_id', '=', project.id)
      .where('name', '=', found.placement)
      .executeTakeFirst()) !== undefined
      ? found.placement
      : null;
  const created = await wdb
    .insertInto('code_workflows')
    .values({
      project_id: project.id,
      name: body.name,
      description: found.description,
      latest_version: 1,
      created_at: now,
      updated_at: now,
      forked_from: JSON.stringify(found.parent),
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  await wdb
    .insertInto('code_workflow_versions')
    .values({
      workflow_id: created.id,
      version: 1,
      source: found.source,
      sha: found.parent.sha,
      note: body.note.trim(),
      created_by: principal.userId,
      created_at: now,
      how: JSON.stringify(how),
      flags: JSON.stringify(descriptionFlags(found.source, how, chain)),
      chain: JSON.stringify(chain),
      placement,
    })
    .execute();
  return workflowView(wdb, created.id);
}

export async function workflowDiff(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  projectId: string,
  workflowId: string,
  against: string,
): Promise<CodeWorkflowDiff> {
  const project = await projectFor(db, services, principal, projectId, 'read');
  const wdb = workflowsDb(db);
  const row = await workflowRow(wdb, project.id, workflowId);
  const latest = await versionSource(wdb, row.id, row.latest_version);
  let from: CodeWorkflowDiff['from'];
  let before: string;
  if (against === 'parent') {
    const parent = jsonOf<CodeWorkflowParent | null>(row.forked_from, null);
    if (parent === null) throw notFound('A parent (this workflow was not forked)');
    const first = await versionSource(wdb, row.id, 1);
    from = { label: 'parent', name: parent.name, version: parent.version, sha: parent.sha };
    before = first.source;
  } else {
    const number = Number(against);
    if (!Number.isInteger(number) || number < 1) throw notFound('That version');
    const earlier = await versionSource(wdb, row.id, number);
    from = { label: 'version', name: row.name, version: earlier.version, sha: earlier.sha };
    before = earlier.source;
  }
  const diff = lineDiff(before, latest.source);
  return {
    workflowId: row.id,
    from,
    to: { version: latest.version, sha: latest.sha },
    lines: diff.lines.slice(0, 20_000),
    added: diff.added,
    removed: diff.removed,
  };
}
