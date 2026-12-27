/**
 * A project's folder layout (A1.21): every project has ONE root folder, and everything an agent makes for it lands in
 * a named place inside it, never loose at the top level ("no huge soup of floating project files",
 * 2026-11-16):
 *
 *   repos/                          further repositories (the project's own repository is the folder itself)
 *   <data folder>/plans/            plans (where the harness's plan store already keeps them)
 *   notes/                          notes, write-ups, research
 *   artifacts/                      things made to be looked at: screenshots, diagrams, built pages
 *   outputs/                        exports and results: reports, data files, archives
 *   <data folder>/scratch/<session> temporary files, one folder per session, removed when it ends
 *
 * The data folder is the brand's (`projectFolderOf` in brand/derive.ts; the reference server's PROJECT_FOLDER): this
 * module never spells it, a host passes it in. Paths here are project-relative POSIX paths.
 */
import { isAppFolder } from '../instructions/index.ts';

export const LAYOUT_KINDS = ['repository', 'plan', 'note', 'artifact', 'output', 'scratch'] as const;
export type LayoutKind = (typeof LAYOUT_KINDS)[number];

export interface ProjectLayout {
  /** The project data folder's name (`.acme`). */
  readonly dataFolder: string;
  /** Each kind's folder, relative to the project folder. */
  readonly folders: Readonly<Record<LayoutKind, string>>;
}

/** The standard layout for a project whose data folder is `dataFolder`. Throws for anything but one dot-folder. */
export function projectLayout(dataFolder: string): ProjectLayout {
  if (!isAppFolder(dataFolder)) throw new Error(`not a project data folder: ${dataFolder}`);
  return {
    dataFolder,
    folders: {
      repository: 'repos',
      plan: `${dataFolder}/plans`,
      note: 'notes',
      artifact: 'artifacts',
      output: 'outputs',
      scratch: `${dataFolder}/scratch`,
    },
  };
}

const SAFE_SEGMENT = /^[\p{L}\p{N}][\p{L}\p{N} ._-]*$/u;

/** One path segment a layout path may carry: no separators, no dot-dot, no leading dot. */
export function isSafeSegment(segment: string): boolean {
  return segment.length <= 200 && SAFE_SEGMENT.test(segment) && !segment.includes('..');
}

/** The session's own scratch folder (temporary files: TMPDIR for its commands; removed when the session ends). */
export function sessionScratch(layout: ProjectLayout, sessionId: string): string {
  if (!isSafeSegment(sessionId)) throw new Error(`not a session id: ${sessionId}`);
  return `${layout.folders.scratch}/${sessionId}`;
}

/** Where a file of `kind` named `name` goes (`name` may hold sub-folders: `2026/report.csv`). */
export function placeFor(layout: ProjectLayout, kind: LayoutKind, name: string): string {
  const segments = name.split('/').filter((segment) => segment !== '');
  if (segments.length === 0 || !segments.every(isSafeSegment)) throw new Error(`not a file name: ${name}`);
  return `${layout.folders[kind]}/${segments.join('/')}`;
}

const BY_EXTENSION: Readonly<Record<string, LayoutKind>> = {
  md: 'note',
  markdown: 'note',
  txt: 'note',
  rst: 'note',
  org: 'note',
  png: 'artifact',
  jpg: 'artifact',
  jpeg: 'artifact',
  gif: 'artifact',
  webp: 'artifact',
  svg: 'artifact',
  html: 'artifact',
  mp4: 'artifact',
  webm: 'artifact',
};

/** The kind a loose file most likely is, by its name (what "move to project" files it under). Default: an output. */
export function kindOfFile(fileName: string): LayoutKind {
  const base = fileName.slice(fileName.lastIndexOf('/') + 1).toLowerCase();
  if (/(^|[-_.])plan([-_.]|$)/.test(base) && base.endsWith('.md')) return 'plan';
  const dot = base.lastIndexOf('.');
  const extension = dot <= 0 ? '' : base.slice(dot + 1);
  return BY_EXTENSION[extension] ?? 'output';
}

/** Which layout folder a project-relative path is in, or null (the project's own files, or loose at the top). */
export function kindOfPath(layout: ProjectLayout, relative: string): LayoutKind | null {
  const clean = relative.replace(/^\.\//, '');
  // The longest folder first: `<data>/scratch` and `<data>/plans` sit inside the data folder.
  const ordered = [...LAYOUT_KINDS].sort((a, b) => layout.folders[b].length - layout.folders[a].length);
  for (const kind of ordered) {
    const folder = layout.folders[kind];
    if (clean === folder || clean.startsWith(`${folder}/`)) return kind;
  }
  return null;
}

/** What every agent is told (its instructions and `get_project_layout` say the same): where things go. */
export function layoutText(layout: ProjectLayout, projectFolder: string): string {
  const f = layout.folders;
  return [
    '## Where files go in this project',
    '',
    `This project's folder is \`${projectFolder}\`. Everything you make for the project goes inside it, in the folder`,
    'for its kind, never loose at the top level and never in your home folder, /tmp or a repository root:',
    '',
    `- plans: \`${f.plan}/\``,
    `- notes, write-ups and research: \`${f.note}/\``,
    `- artifacts (screenshots, diagrams, built pages): \`${f.artifact}/\``,
    `- outputs and exports (reports, data files, archives): \`${f.output}/\``,
    `- further repositories: \`${f.repository}/<name>/\``,
    `- temporary files: your session's own \`${f.scratch}/<session>/\` (TMPDIR points there; it is removed when the`,
    '  session ends)',
    '',
    'You may read and look around outside the project where your rules allow. Writing outside it needs the',
    'permission to do so AND a reason: call `declare_outside_write` with the path and why first. A write outside',
    'without both is refused, and every one that goes through is shown on the session and logged.',
  ].join('\n');
}
