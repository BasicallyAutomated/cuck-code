/**
 * Publishing a starter and making a project from one (A5.8). The projects service is behind `StarterProjectsPort`, so
 * this never writes a project row itself: it asks for a project and then writes the starter's files and its
 * instructions file into it.
 */
import { problemsOf, visibleTo, type StarterProblem, type Viewer } from './rules.ts';
import { INSTRUCTIONS_PATH, type Starter, type StarterLevel } from './types.ts';

export interface StarterProjectsPort {
  /** A new, empty project the person owns (in the viewer's organisation when `orgId` is set). */
  createProject(input: { readonly name: string; readonly userId: string; readonly orgId: string | null }): Promise<{
    readonly id: string;
  }>;
  writeFile(projectId: string, path: string, content: string): Promise<void>;
}

export interface StarterStore {
  put(starter: Starter): Promise<void>;
  get(id: string): Promise<Starter | null>;
  all(): Promise<readonly Starter[]>;
}

export const memoryStarterStore = (): StarterStore => {
  const rows = new Map<string, Starter>();
  return {
    put: (starter) => Promise.resolve(void rows.set(starter.id, starter)),
    get: (id) => Promise.resolve(rows.get(id) ?? null),
    all: () => Promise.resolve([...rows.values()]),
  };
};

/** Who may publish at a level: the hub's admins for `hub`, an organisation's admins for `org`, anyone for `personal`. */
export type MayPublish = (level: StarterLevel, viewer: Viewer, starter: Starter) => Promise<boolean>;

export async function publishStarter(
  store: StarterStore,
  mayPublish: MayPublish,
  viewer: Viewer,
  starter: Starter,
): Promise<
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: 'forbidden' }
  | { readonly ok: false; readonly reason: 'invalid'; readonly problems: readonly StarterProblem[] }
> {
  const problems = problemsOf(starter);
  if (problems.length > 0) return { ok: false, reason: 'invalid', problems };
  // A starter is published as the viewer's own: a personal one for someone else, or an org's for another org, is refused.
  const own =
    starter.level === 'hub' ||
    (starter.level === 'org' && starter.orgId === viewer.orgId) ||
    (starter.level === 'personal' && starter.ownerUserId === viewer.userId);
  if (!own || !(await mayPublish(starter.level, viewer, starter))) return { ok: false, reason: 'forbidden' };
  await store.put(starter);
  return { ok: true };
}

export async function createFromStarter(
  store: StarterStore,
  projects: StarterProjectsPort,
  viewer: Viewer,
  starterId: string,
  name: string,
): Promise<
  | { readonly ok: true; readonly projectId: string; readonly files: readonly string[] }
  | { readonly ok: false; readonly reason: 'no_starter' | 'not_a_project' | 'invalid' }
> {
  const starter = await store.get(starterId);
  // Not visible reads exactly as missing: a starter of another organisation is not confirmed to exist.
  if (starter === null || !visibleTo(starter, viewer)) return { ok: false, reason: 'no_starter' };
  if (starter.kind !== 'project') return { ok: false, reason: 'not_a_project' };
  if (problemsOf(starter).length > 0) return { ok: false, reason: 'invalid' };
  const project = await projects.createProject({ name, userId: viewer.userId, orgId: viewer.orgId });
  const written: string[] = [];
  for (const file of starter.files) {
    await projects.writeFile(project.id, file.path, file.content);
    written.push(file.path);
  }
  if (starter.instructions !== '') {
    await projects.writeFile(project.id, INSTRUCTIONS_PATH, starter.instructions);
    written.push(INSTRUCTIONS_PATH);
  }
  return { ok: true, projectId: project.id, files: written };
}
