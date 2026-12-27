/**
 * The harness's own files for a session or a project (A2.24, A2.26–A2.28): plans and the project's knowledge (the
 * project data folder's `plans/` and `knowledge/`; `PROJECT_FOLDER`), read and written through a tool host of their own on the project, in Auto-edit, so a
 * plan saved in plan mode or a person's approval never waits on the session's permission prompts (and never shows up
 * as an edit to review in Manual). The agent itself never writes these: the runtime's gate refuses it.
 */
import {
  filePlanStore,
  knowledgeStore,
  toolHostFiles,
  type HarnessOptions,
  type KnowledgeStore,
  type PlanStore,
  type ProjectFiles,
} from '@cuckcode/agent-runtime';
import type { ToolHost } from '../../../packages/tool-host/src/host/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import type { AppServices } from '../../core/module.ts';
import { hostingOf, lazyToolHost } from '../sessions/hosting.ts';

export interface HarnessFiles {
  readonly files: ProjectFiles;
  /** The project data folder (the config's PROJECT_FOLDER). */
  readonly dataFolder: string;
  readonly plans: PlanStore;
  readonly knowledge: KnowledgeStore;
  close(): Promise<void>;
}

/** Opens the harness's own host on a project (the hosting's `harnessHost`), or null when the hosting has none. */
export function harnessOpener(
  services: AppServices,
  principal: Principal,
  projectId: string,
  need: 'read' | 'work',
): (() => Promise<{ readonly host: ToolHost; dispose(): Promise<void> }>) | null {
  const open = hostingOf(services).harnessHost;
  return open === undefined ? null : () => open(principal, projectId, need);
}

/**
 * The project's harness files through their own host (never the turn's: its permission mode is set apart), opened on
 * first use. Close it when the request ends.
 */
export function harnessFiles(
  open: () => Promise<{ readonly host: ToolHost; dispose(): Promise<void> }>,
  dataFolder: string,
): HarnessFiles {
  const host = lazyToolHost(open);
  void host.setMode('acceptEdits');
  const files = toolHostFiles(host);
  return {
    files,
    dataFolder,
    plans: filePlanStore(files, dataFolder),
    knowledge: knowledgeStore(files, dataFolder),
    close: () => host.close(),
  };
}

/** A turn's harness files, or null when the hosting opens no harness host (a test's: no plans, no rules). */
export function harnessFilesFor(services: AppServices, principal: Principal, projectId: string): HarnessFiles | null {
  const open = harnessOpener(services, principal, projectId, 'work');
  return open === null ? null : harnessFiles(open, services.config.PROJECT_FOLDER);
}

/** Tripwires fired per session, kept across the per-request runtimes (one fires once per session); bounded. */
const fired = new WeakMap<AppServices, Map<string, Set<string>>>();
const MAX_SESSIONS = 2000;

export function firedTripwiresOf(services: AppServices): Map<string, Set<string>> {
  let map = fired.get(services);
  if (map === undefined) {
    map = new Map();
    fired.set(services, map);
  }
  while (map.size > MAX_SESSIONS) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
  return map;
}

/** The runtime's harness over the project's files: plans, accepted invariants, tripwires' own text, the fired set. */
export function sessionHarness(services: AppServices, files: HarnessFiles): HarnessOptions {
  return {
    dataFolder: files.dataFolder,
    planStore: files.plans,
    ...files.knowledge.harnessOf(),
    firedTripwires: firedTripwiresOf(services),
  };
}
