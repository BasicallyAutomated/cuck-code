/**
 * The workflows' tables (./migrations/0001_code_workflows.sql; 0002: the library, chains, placement and kits; 0003:
 * the harnesses of ../harnesses, mounted by this module) and the handle the services query them through.
 */
import type { Generated, Kysely } from 'kysely';
import type { CoreTables } from '../../core/db/database.ts';
import type { CodeProjectTables } from '../code/projects-repo.ts';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs a Record
export type WorkflowTables = {
  code_workflows: {
    id: Generated<string>;
    project_id: string;
    name: string;
    description: Generated<string>;
    latest_version: Generated<number>;
    created_at: Generated<Date>;
    updated_at: Generated<Date>;
    forked_from: unknown;
  };
  code_workflow_versions: {
    workflow_id: string;
    version: number;
    source: string;
    sha: string;
    note: Generated<string>;
    created_by: string | null;
    created_at: Generated<Date>;
    how: Generated<unknown>;
    flags: Generated<unknown>;
    chain: Generated<unknown>;
    placement: string | null;
  };
  code_workflow_library: {
    id: Generated<string>;
    scope: 'org' | 'hub';
    org_id: string | null;
    name: string;
    description: Generated<string>;
    version: number;
    source: string;
    sha: string;
    from_project_id: string | null;
    from_workflow_id: string | null;
    promoted_by: string | null;
    promoted_at: Generated<Date>;
    how: Generated<unknown>;
    chain: Generated<unknown>;
    placement: string | null;
  };
  code_workflow_step_cache: {
    workflow_id: string;
    cache_key: string;
    result: unknown;
    created_at: Generated<Date>;
  };
  code_workflow_runs: {
    id: Generated<string>;
    workflow_id: string;
    version: number;
    status: 'done' | 'failed' | 'refused' | 'waiting';
    detail: unknown;
    started_by: string | null;
    started_at: Date;
    finished_at: Date;
    trigger_output_id: string | null;
  };
  code_workflow_outputs: {
    id: Generated<string>;
    workflow_id: string;
    run_id: string;
    name: string;
    value: unknown;
    published_at: Generated<Date>;
  };
  code_placement_policies: {
    project_id: string;
    name: string;
    version: number;
    rules: unknown;
    fallback: string | null;
    note: string;
    created_by: string | null;
    created_at: Generated<Date>;
  };
  code_workflow_kits: {
    workflow_id: string;
    version: number;
    kit: unknown;
    sha: string;
    status: 'proven' | 'refused';
    proof: unknown;
    note: string;
    created_by: string | null;
    created_at: Generated<Date>;
  };
  code_harnesses: {
    id: Generated<string>;
    project_id: string;
    name: string;
    version: number;
    spec: unknown;
    status: 'active' | 'proposed' | 'rejected' | 'superseded';
    note: string;
    proposed_by_agent: Generated<boolean>;
    proposed_session_id: string | null;
    created_by: string | null;
    created_at: Generated<Date>;
    decided_by: string | null;
    decided_at: Date | null;
    decision_note: string | null;
  };
  code_workflow_questions: {
    workflow_id: string;
    step_key: string;
    question: string;
    choices: unknown;
    answer: string | null;
    answered_by: string | null;
    created_at: Generated<Date>;
  };
};

export type WorkflowDb = Kysely<CoreTables & CodeProjectTables & WorkflowTables>;

export const workflowsDb = (db: Kysely<CoreTables>): WorkflowDb =>
  db.$extendTables<CodeProjectTables & WorkflowTables>();
