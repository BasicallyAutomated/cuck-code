/**
 * The `instructions` folder (devices program D15): `read_instructions` loads one section of an instruction file the
 * session was given only in part (./fit.ts: its always sections, its start and a heading index), or that file's
 * index. Read-only.
 *
 *  - `{ path }`: every heading of level 1 to 3 with its line and size;
 *  - `{ path, section }`: that section's full text, the heading matched by its text (ignoring case and the always
 *    marker), its slug (`production-identity-pins`) or `line N`. A section over MAX_SECTION_CHARS gives its start and
 *    the headings inside it, to ask for one of them.
 *
 * Only an instruction file can be read this way: a root or nested `AGENTS.md` / `CLAUDE.md`, `CLAUDE.local.md`, a
 * `.claude/rules/**` file or one of the host app's `<app folder>/rules/**`; any other path is refused (the file tools
 * are for the rest). The file is read through the same source the loader used for the session (the project's folder
 * on the hub, or the checkout the session's tools act on), as the loader reads it: frontmatter stripped, imports
 * followed, so the headings and their sizes are the index's.
 *
 * Like `secrets`, the tool exists only where a host gives the source (`createInstructionToolSet`, passed in
 * `extraToolSets`); the registered `toolset` is the folder's empty default.
 */
import { normalizeRelative } from '../../planning/paths.ts';
import type { AgentSession } from '../../types.ts';
import { defineTool, defineToolSet, type AgentToolResult, type ToolSet } from '../types.ts';
import { f, object } from '../shared/schema.ts';
import type { InstructionSource } from './index.ts';
import { FILE_CHARS } from './budget.ts';
import { headingKey, headingSlug, sectionsOf } from './fit.ts';
import { INSTRUCTION_NAMES, readInstruction } from './load.ts';
import { READ_INSTRUCTIONS_TOOL, type InstructionSection } from './sections.ts';

/** The most of one section an answer carries; past it, the section's start and its inner headings. */
export const MAX_SECTION_CHARS = FILE_CHARS;

export interface InstructionToolAccess {
  /** The host app's project folder (`.acmecode`): its `rules/**` are instruction files. */
  readonly appFolder: string;
  /** The session's instruction source (the loader's); null when the project's folder cannot be read. */
  source(session: AgentSession, signal: AbortSignal): Promise<InstructionSource | null>;
}

/** Whether a root-relative path is an instruction file the loaders read (any other path is refused). */
export function isInstructionPath(path: string, appFolder: string): boolean {
  const name = path.slice(path.lastIndexOf('/') + 1);
  if ((INSTRUCTION_NAMES as readonly string[]).includes(name)) return true;
  if (path === 'CLAUDE.local.md') return true;
  if (!path.endsWith('.md')) return false;
  return path.startsWith('.claude/rules/') || path.startsWith(`${appFolder}/rules/`);
}

/**
 * The section `query` names: by heading text (ignoring case, spaces and the always marker), by slug, by `line N`,
 * then by a heading that CONTAINS the text when exactly one does. Every match, in file order (the first is answered).
 */
export function findSections(
  sections: readonly InstructionSection[],
  query: string,
  lineOffset = 0,
): readonly InstructionSection[] {
  const byLine = /^(?:line\s*)?(\d+)$/i.exec(query.trim());
  if (byLine !== null) {
    const line = Number(byLine[1]);
    return sections.filter((section) => section.line + lineOffset === line);
  }
  const key = headingKey(query);
  const exact = sections.filter((section) => headingKey(section.heading) === key);
  if (exact.length > 0) return exact;
  const slug = headingSlug(query);
  const slugged = sections.filter((section) => headingSlug(section.heading) === slug);
  if (slugged.length > 0) return slugged;
  const containing = sections.filter((section) => headingKey(section.heading).includes(key));
  return containing.length === 1 ? containing : [];
}

const indexOf = (sections: readonly InstructionSection[], lineOffset: number) =>
  sections.map((section) => ({
    heading: section.heading,
    level: section.level,
    line: section.line + lineOffset,
    chars: section.chars,
    ...(section.always ? { always: true } : {}),
  }));

const input = object({
  path: f.string('The instruction file, root-relative, as the index names it (CLAUDE.md, apps/server/CLAUDE.md).', {
    min: 1,
    max: 1_000,
  }),
  section: f
    .string(
      'The heading to load, as the index shows it (without the #s), its slug, or "line N". Leave it out for the index.',
      { min: 1, max: 500 },
    )
    .optional(),
});

export function createInstructionToolSet(access: InstructionToolAccess): ToolSet {
  return defineToolSet('instructions', () => [
    defineTool({
      name: READ_INSTRUCTIONS_TOOL,
      description:
        'Loads one section of an instruction file (CLAUDE.md, AGENTS.md, CLAUDE.local.md, a rules file) that you were ' +
        'given only in part: such a file ends with an index of its headings and a "[cut: …]" line naming this tool. ' +
        'With a section (its heading as the index shows it, its slug, or "line N"), you get that section in full; ' +
        'without one, the index (every heading of level 1 to 3, its line and size). Read the section before work it ' +
        'covers: the rules in it apply even though they were not in your starting context. It reads instruction ' +
        'files only (use the file tools for anything else) and changes nothing.',
      input: input.schema,
      inputJsonSchema: input.json,
      readOnly: true,
      effect: 'edit',
      tier: 1,
      target: (given) => (given.section === undefined ? given.path : `${given.path} § ${given.section}`),
      async execute(context, given): Promise<AgentToolResult<unknown>> {
        const path = normalizeRelative(given.path);
        if (path === null || !isInstructionPath(path, access.appFolder))
          return {
            ok: false,
            reason: 'refused',
            message:
              `${given.path} is not an instruction file of this project (AGENTS.md, CLAUDE.md, CLAUDE.local.md, ` +
              `.claude/rules/**, ${access.appFolder}/rules/**): read it with the file tools.`,
          };
        const source = await access.source(context.session, context.signal).catch(() => null);
        if (source === null)
          return { ok: false, reason: 'gap', message: "The project's instruction files cannot be read right now." };
        const read = await readInstruction(source, path).catch(() => null);
        if (read === null) return { ok: false, reason: 'gap', message: `There is no instruction file at ${path}.` };
        const sections = sectionsOf(read.text, read.always);
        const offset = read.lineOffset;
        if (given.section === undefined)
          return {
            ok: true,
            value: {
              path,
              chars: read.text.length,
              sections: indexOf(sections, offset),
              ...(sections.length === 0 ? { note: 'This file has no headings: read it with the file tools.' } : {}),
            },
          };
        const matches = findSections(sections, given.section, offset);
        const found = matches[0];
        if (found === undefined)
          return {
            ok: false,
            reason: 'invalid',
            message:
              `No heading of ${path} matches "${given.section}". Its headings: ` +
              (sections.length === 0
                ? 'none (read the file with the file tools).'
                : sections
                    .slice(0, 60)
                    .map((section) => `${section.heading} (line ${String(section.line + offset)})`)
                    .join('; ')),
          };
        const whole = read.text.slice(found.start, found.end).replace(/\s+$/, '');
        const others =
          matches.length > 1
            ? {
                note:
                  `${String(matches.length)} headings match; this is the one at line ${String(found.line + offset)}. ` +
                  `The others: ${matches
                    .slice(1)
                    .map((section) => `line ${String(section.line + offset)}`)
                    .join(', ')} (ask with section "line N").`,
              }
            : {};
        const base = {
          path,
          heading: found.heading,
          level: found.level,
          line: found.line + offset,
          chars: whole.length,
        };
        if (whole.length <= MAX_SECTION_CHARS) return { ok: true, value: { ...base, text: whole, ...others } };
        const head = whole.slice(0, MAX_SECTION_CHARS);
        const lineEnd = head.lastIndexOf('\n');
        const inner = sections.filter(
          (section) => section !== found && section.start >= found.start && section.end <= found.end,
        );
        return {
          ok: true,
          value: {
            ...base,
            text: lineEnd > 0 ? head.slice(0, lineEnd) : head,
            partial: true,
            subsections: indexOf(inner, offset),
            note:
              `This section is ${String(whole.length)} characters: its start is above. Ask for one of its subsections ` +
              (inner.length === 0 ? '(it has none: read the rest with the file tools).' : 'by heading.'),
            ...others,
          },
        };
      },
    }),
  ]);
}

export const toolset: ToolSet = defineToolSet('instructions', () => []);
