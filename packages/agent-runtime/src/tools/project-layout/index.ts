/**
 * The `project-layout` folder (A1.21, A1.22): `get_project_layout` says where everything for the project goes (the
 * same text every agent gets in its instructions, ./layout.ts › layoutText), and `declare_outside_write` records why
 * the session needs to write outside its project folder, which the folder gate (./gate.ts) requires besides the
 * person's permission.
 *
 * Like `capability-gaps`, the tools exist only where a host supplies what they need (`createProjectLayoutToolSet`, in
 * `extraToolSets`: the session's layout and its declarations); the registered `toolset` is the folder's empty default.
 */
import { defineTool, defineToolSet, type AgentToolResult, type ToolSet } from '../types.ts';
import { f, object } from '../shared/schema.ts';
import { REASON_MAX, REASON_MIN, type OutsideWriteDeclarations } from './declarations.ts';
import { LAYOUT_KINDS, layoutText, sessionScratch, type LayoutKind, type ProjectLayout } from './layout.ts';

export const PROJECT_LAYOUT_FOLDER = 'project-layout';
export const GET_PROJECT_LAYOUT = 'get_project_layout';
export const DECLARE_OUTSIDE_WRITE = 'declare_outside_write';

export interface ProjectLayoutView {
  /** The project folder, absolute as the session's tool host sees it. */
  readonly projectFolder: string;
  readonly folders: Readonly<Record<LayoutKind, string>>;
  /** This session's own scratch folder (project-relative). */
  readonly scratch: string;
  readonly rules: string;
}

export interface ProjectLayoutSource {
  readonly layout: ProjectLayout;
  readonly projectFolder: string;
  readonly declarations: OutsideWriteDeclarations;
  readonly now?: () => Date;
}

/** What `get_project_layout` answers for `sessionId`. */
export function layoutView(source: ProjectLayoutSource, sessionId: string): ProjectLayoutView {
  return {
    projectFolder: source.projectFolder,
    folders: Object.fromEntries(LAYOUT_KINDS.map((kind) => [kind, source.layout.folders[kind]])) as Record<
      LayoutKind,
      string
    >,
    scratch: sessionScratch(source.layout, sessionId),
    rules: layoutText(source.layout, source.projectFolder),
  };
}

const empty = object({});
const declareInput = object({
  path: f.string(
    'The file or folder outside the project you need to write (absolute, or relative to the tool root). A folder ' +
      'covers everything under it.',
    { min: 1, max: 1_000 },
  ),
  reason: f.string('Why it has to be written there and not inside the project, in one sentence.', {
    min: REASON_MIN,
    max: REASON_MAX,
  }),
});

export function createProjectLayoutToolSet(source: ProjectLayoutSource): ToolSet {
  const now = source.now ?? (() => new Date());
  return defineToolSet(PROJECT_LAYOUT_FOLDER, () => [
    defineTool({
      name: GET_PROJECT_LAYOUT,
      description:
        'Where files go in this project: its folder, the folder for each kind of file (plans, notes, artifacts, ' +
        "outputs and exports, further repositories) and your session's scratch folder for temporary files. Call it " +
        'before creating a file you are not sure where to put. It only reads; it creates nothing.',
      input: empty.schema,
      inputJsonSchema: empty.json,
      readOnly: true,
      effect: 'memory',
      tier: 1,
      target: () => 'project layout',
      execute: (context): Promise<AgentToolResult<ProjectLayoutView>> =>
        Promise.resolve({ ok: true, value: layoutView(source, context.session.id) }),
    }),
    defineTool({
      name: DECLARE_OUTSIDE_WRITE,
      description:
        'Before writing anything OUTSIDE the project folder (a file in another folder, a dotfile in the home ' +
        'folder), say where and why. It does not write anything and grants nothing: the write still needs the ' +
        "person's permission to write outside the project, and without it the write is refused. Every write " +
        'outside is shown on the session and logged with this reason. Temporary files never need it: they go in ' +
        'your scratch folder (TMPDIR).',
      input: declareInput.schema,
      inputJsonSchema: declareInput.json,
      // Recording a reason changes nothing on disk; the write it explains is what the gate decides.
      readOnly: true,
      effect: 'memory',
      tier: 1,
      target: (value) => value.path,
      execute(_context, value): Promise<AgentToolResult<unknown>> {
        try {
          const declared = source.declarations.declare(value.path, value.reason, now());
          return Promise.resolve({
            ok: true,
            value: {
              path: declared.path,
              reason: declared.reason,
              note: 'Recorded. The write itself still needs the permission.',
            },
          });
        } catch (error) {
          return Promise.resolve({ ok: false, reason: 'invalid', message: (error as Error).message });
        }
      },
    }),
  ]);
}

export const toolset: ToolSet = defineToolSet(PROJECT_LAYOUT_FOLDER, () => []);

export { OutsideWriteDeclarations, REASON_MAX, REASON_MIN, type OutsideWriteDeclaration } from './declarations.ts';
export {
  LAYOUT_KINDS,
  isSafeSegment,
  kindOfFile,
  kindOfPath,
  layoutText,
  placeFor,
  projectLayout,
  sessionScratch,
  type LayoutKind,
  type ProjectLayout,
} from './layout.ts';
export {
  projectFolderGate,
  type FolderGateOptions,
  type OutsideWriteEntry,
  type OutsideWriteOutcome,
  type StrayFile,
  type StraySighting,
  type StrayWatch,
} from './gate.ts';
export { isWithin, normalizeAbsolute, relativeWithin, toHostAbsolute, type HostPaths } from './paths.ts';
export { withLayoutInstructions } from './instructions.ts';
