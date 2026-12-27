/**
 * ExecPlan sections for the project's documents (round two, HORIZON, A5.46; switch `execPlan`): a plan a long run can
 * resume from keeps four living sections, and a handoff must say where the work stands.
 *
 *   Progress                   timestamped: what is done and what remains
 *   Decision Log               what was decided, and why
 *   Surprises & Discoveries    what turned out differently than expected
 *   Outcomes & Retrospective   what the work achieved, and what to do differently
 *
 * While the switch is on, an AGENT's handoff without a Progress section is refused (a person's edit never is), the
 * handoff the server writes at a turn's end always has one, and the session-end gate asks for the plan's Progress
 * (../../sessions/session-end.ts) while the plan is OPEN. A plan document says it is finished or set aside with a
 * status line of its own (`Status: closed …`, `Status: done …`, at the start of a line, the first such line), which the
 * person's Close plan writes (`withPlanStatus`) and an agent may write too: then nothing asks for its Progress, and a
 * later session reads it as a record of earlier work. Pure, except `execPlanOn`, which reads the project's switches.
 */
import type { Kysely } from 'kysely';
import { parseQualityArm, resolveQualitySwitches, type QualitySwitches } from '@cuckcode/agent-runtime/quality';
import type { CoreTables } from '../../../core/db/database.ts';
import { readProjectQuality } from '../../quality/settings.ts';

export const EXEC_PLAN_SECTIONS = [
  'Progress',
  'Decision Log',
  'Surprises & Discoveries',
  'Outcomes & Retrospective',
] as const;
export type ExecPlanSection = (typeof EXEC_PLAN_SECTIONS)[number];

const headingOf = (line: string): string | null => /^#{1,6}\s+(.+?)\s*#*\s*$/.exec(line)?.[1] ?? null;

const normal = (text: string): string =>
  text
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/\band\b/g, '&')
    .trim();

/**
 * A heading is a section when it equals the name, or starts with it and goes on with a timestamp or note
 * (`Progress (2026-12-07 01:25 UTC)`, `Progress: …`, `Progress - …`).
 */
const same = (heading: string, section: string): boolean => {
  const have = normal(heading);
  const want = normal(section);
  return have === want || (have.startsWith(want) && /^[\s(:\-–—,[]/.test(have.slice(want.length)));
};

/** The sections a body has (by heading, any level, case and `and`/`&` ignored). */
export function sectionsOf(body: string): readonly ExecPlanSection[] {
  const headings = body
    .split('\n')
    .map(headingOf)
    .filter((heading): heading is string => heading !== null);
  return EXEC_PLAN_SECTIONS.filter((section) => headings.some((heading) => same(heading, section)));
}

export const hasProgress = (body: string): boolean => sectionsOf(body).includes('Progress');

export const missingSections = (body: string): readonly ExecPlanSection[] => {
  const have = sectionsOf(body);
  return EXEC_PLAN_SECTIONS.filter((section) => !have.includes(section));
};

/** One section's text (its lines up to the next heading of the same or a higher level), or null. */
export function sectionText(body: string, section: ExecPlanSection): string | null {
  const lines = body.split('\n');
  const start = lines.findIndex((line) => {
    const heading = headingOf(line);
    return heading !== null && same(heading, section);
  });
  if (start === -1) return null;
  const level = /^#+/.exec(lines[start] ?? '')?.[0].length ?? 2;
  const out: string[] = [];
  for (const line of lines.slice(start + 1)) {
    const depth = /^#+/.exec(line)?.[0].length;
    if (depth !== undefined && depth <= level && headingOf(line) !== null) break;
    out.push(line);
  }
  const text = out.join('\n').trim();
  return text === '' ? null : text;
}

/** The plan with every missing section appended, each with a line saying what it holds. */
export function withExecPlanSections(body: string): string {
  const missing = missingSections(body);
  if (missing.length === 0) return body;
  const hint: Readonly<Record<ExecPlanSection, string>> = {
    Progress: '- [ ] (timestamped: what is done, what remains)',
    'Decision Log': '- (what was decided, and why)',
    'Surprises & Discoveries': '- (what turned out differently than expected)',
    'Outcomes & Retrospective': '- (what the work achieved, what to do differently)',
  };
  return [body.trimEnd(), ...missing.map((section) => `\n## ${section}\n\n${hint[section]}`)].join('\n').trimStart();
}

/** The plan document's own status line: `Status: <word> …` at the start of a line (bold or not), the first one. */
const STATUS_LINE = /^[ \t]*(?:\*\*)?Status(?:\*\*)?[ \t]*:[ \t]*(?:\*\*)?[ \t]*([A-Za-z][A-Za-z -]*)/im;
/** What a status line says when the plan has ended. */
const ENDED_WORDS = /^(closed|done|finished|complete|completed|set aside|abandoned|superseded)\b/i;

/** Whether the plan document says it is finished or set aside (its first status line); a plan with none is open. */
export function planDocumentEnded(body: string): boolean {
  const word = STATUS_LINE.exec(body)?.[1]?.trim() ?? null;
  return word !== null && ENDED_WORDS.test(word);
}

/**
 * The plan document with its status line set to `line` (`Status: closed on 2026-11-29 …`): the first status line is
 * replaced, else the line goes under the title (the first heading), else at the top. Nothing else changes.
 */
export function withPlanStatus(body: string, line: string): string {
  const match = STATUS_LINE.exec(body);
  if (match !== null) {
    const start = body.lastIndexOf('\n', match.index) + 1;
    const end = body.indexOf('\n', match.index);
    return `${body.slice(0, start)}${line}${end === -1 ? '' : body.slice(end)}`;
  }
  const lines = body.split('\n');
  const title = lines.findIndex((entry) => headingOf(entry) !== null);
  if (title === -1) return `${line}\n\n${body}`;
  return [...lines.slice(0, title + 1), '', line, ...lines.slice(title + 1)].join('\n');
}

/** Why an agent's handoff is refused under the switch, or null when it may be written. */
export function handoffRefusal(body: string): string | null {
  if (hasProgress(body)) return null;
  const seen = body
    .split('\n')
    .map(headingOf)
    .filter((heading): heading is string => heading !== null);
  const found =
    seen.length === 0 ? 'the body has no headings' : `headings found: ${seen.map((h) => `"## ${h}"`).join(', ')}`;
  return `A handoff needs a Progress section: a heading that starts with "Progress" (a timestamp after it is fine, such as "## Progress (2026-12-07 01:25 UTC)"), then what is done (with the command and output that proved it) and what remains. Missing: a heading starting with "Progress"; ${found}.`;
}

/** The run's arm, read from the process the way the server's config read it at boot (CUCK_QUALITY_ARM). */
const armOfProcess = (() => {
  let read: { readonly value: ReturnType<typeof parseQualityArm> } | null = null;
  return () => {
    read ??= { value: parseQualityArm(process.env['CUCK_QUALITY_ARM']) };
    return read.value;
  };
})();

/** The project's switches as the documents see them (its own values over the defaults, under the run's arm). */
export async function documentSwitches(
  db: Kysely<CoreTables>,
  orgId: string,
  projectId: string,
): Promise<QualitySwitches> {
  const stored = await readProjectQuality(db, { orgId, projectId }).catch(() => null);
  return resolveQualitySwitches({ project: stored?.switches ?? null, arm: armOfProcess() }).switches;
}

export const execPlanOn = async (db: Kysely<CoreTables>, orgId: string, projectId: string): Promise<boolean> =>
  (await documentSwitches(db, orgId, projectId)).execPlan;
