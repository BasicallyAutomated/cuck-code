/**
 * Other tools' notes and rules the imported repo holds, mapped with no AI (2026-11-21):
 *
 *  - `.serena/memories/**` at any depth: each note becomes a project memory note (`<topic>: <text>`); a note too long
 *    for one is also kept whole as a knowledge document (`<data folder>/knowledge/serena/…`) and its memory note is a
 *    summary pointing at it. The area comes from the note's folder (`kiosk/` → the area whose folder or package is
 *    `kiosk`), else from where the `.serena` folder sits, else from what the text names (../imports/areas.ts).
 *  - `.cursor/rules/**` and `.windsurf/rules/**` at any depth: rules files under `<app folder>/rules/<tool>/`, a rule's
 *    `globs:` becoming `paths:` (re-based onto the folder holding it), `alwaysApply` an unconditional rule, anything
 *    else in a nested folder scoped to that folder. No loader reads those tools' files in place, so these are copies.
 *
 * Both read the project's own tree (the files the import copied), not the bundle: the repo is already there.
 */
import { createHash } from 'node:crypto';
import { createMemory, forgetMemory, MAX_MEMORY_CHARS, MemoryRefusal, provenanceFor } from '@cuckcode/memory';
import type { ClaudeTransferApplied, ClaudeTransferAreaView } from '../../../src/api/contract/index.ts';
import { transaction } from '../../core/db/tenancy.ts';
import { areaForFolderName, areaForText, areaHolding } from '../imports/areas.ts';
import { callerOf } from '../memory/engine.ts';
import { engineFor } from '../memory/engine-for.ts';
import {
  appFolder,
  dataFolder,
  readIfFile,
  writeIfChanged,
  type Context as TransferContext,
  type Mutable,
} from './context.ts';
import { claudeTransferDb } from './repo.ts';

/** At most this many notes of one tool are read (a pathological tree stays bounded). */
export const MAX_TOOL_NOTES = 500;
const MAX_TOOL_NOTE_BYTES = 1024 * 1024;

const SERENA = /^(?:(.*)\/)?\.serena\/memories\/(.+\.md)$/;

export interface SerenaNote {
  /** The note's repo path. */
  readonly path: string;
  /** The memory note's text. */
  readonly text: string;
  readonly area: string | null;
  /** Where the whole note is kept as a knowledge document, when it is too long for one note. */
  readonly document: string | null;
}

const flat = (text: string): string => text.replace(/\s+/g, ' ').trim();

/** A Serena note as a memory note (pure): `<topic>: <body>`, or a summary that points at the kept document. */
export function serenaNote(
  repoPath: string,
  text: string,
  areas: readonly ClaudeTransferAreaView[],
  data: string,
): SerenaNote | null {
  const match = SERENA.exec(repoPath);
  if (match === null) return null;
  const holder = match[1] ?? '';
  const inside = match[2] ?? '';
  const segments = inside.split('/');
  const folder = segments.length > 1 ? (segments[0] ?? null) : null;
  const heading = /^#{1,6}\s+(.+)$/m.exec(text)?.[1]?.trim();
  const topic = heading ?? (segments[segments.length - 1] ?? inside).replace(/\.md$/i, '');
  const body = flat(text.replace(/^#{1,6}\s+.+$/m, ''));
  const area =
    (folder === null ? null : areaForFolderName(folder, areas)) ??
    (holder === '' ? null : areaHolding(holder, areas)) ??
    areaForText(text, areas);
  const whole = `${flat(topic)}: ${body}`;
  if (whole.length <= MAX_MEMORY_CHARS) return { path: repoPath, text: whole, area, document: null };
  const document = `${data}/knowledge/serena/${holder === '' ? '' : `${holder}/`}${inside}`;
  const pointer = ` … (the whole note: ${repoPath})`;
  const room = MAX_MEMORY_CHARS - pointer.length;
  return { path: repoPath, text: `${whole.slice(0, Math.max(0, room - 1)).trimEnd()}${pointer}`, area, document };
}

const sha = (text: string): string => createHash('sha256').update(text).digest('hex');

export async function applyToolMemory(c: TransferContext, applied: Mutable<ClaudeTransferApplied>): Promise<void> {
  const paths = (await c.tree()).paths.filter((one) => SERENA.test(one)).slice(0, MAX_TOOL_NOTES);
  const prepared: { readonly note: SerenaNote; readonly raw: string }[] = [];
  for (const repoPath of paths) {
    const raw = await readIfFile(c.project.dir, repoPath);
    if (raw === null || raw.trim() === '' || raw.length > MAX_TOOL_NOTE_BYTES) continue;
    const note = serenaNote(repoPath, raw, c.areas, dataFolder(c));
    if (note !== null) prepared.push({ note, raw });
  }
  let documents = 0;
  for (const { note, raw } of prepared) {
    if (note.document === null) continue;
    await writeIfChanged(c.project.dir, note.document, raw);
    documents += 1;
  }
  let notes = 0;
  await transaction(c.services.db, async (db) => {
    const tdb = claudeTransferDb(db);
    const caller = callerOf(c.principal, [c.project.id]);
    const deps = await engineFor(db, c.orgId, c.services, {});
    const actor = { kind: 'person' as const, personId: c.principal.userId };
    for (const { note } of prepared) {
      const claimPath = `tool:serena/${note.path}`;
      const contentSha = sha(`${note.text}\u0000${note.area ?? ''}`);
      const claim = await tdb
        .selectFrom('claude_transfer_memories')
        .selectAll()
        .where('project_id', '=', c.project.id)
        .where('source_slug', '=', c.slug)
        .where('path', '=', claimPath)
        .executeTakeFirst();
      notes += 1;
      if (claim?.content_sha === contentSha) continue;
      try {
        if (claim !== undefined) {
          await forgetMemory(deps.host, caller, claim.memory_id, actor).catch((error: unknown) => {
            if (!(error instanceof MemoryRefusal && error.reason === 'not-found')) throw error;
          });
        }
        const memory = await createMemory(
          deps.host,
          caller,
          {
            anchor: { kind: 'project', id: c.project.id },
            kind: 'fact',
            categoryId: null,
            text: note.text,
            ...(note.area === null ? {} : { area: note.area }),
            provenance: provenanceFor(caller, `claude-transfer:${c.transferId}`, 'file', 0.9),
            toolName: null,
          },
          actor,
          { threshold: deps.reviewThreshold },
        );
        await tdb
          .deleteFrom('claude_transfer_memories')
          .where('project_id', '=', c.project.id)
          .where('source_slug', '=', c.slug)
          .where('path', '=', claimPath)
          .execute();
        await tdb
          .insertInto('claude_transfer_memories')
          .values({
            project_id: c.project.id,
            source_slug: c.slug,
            path: claimPath,
            content_sha: contentSha,
            memory_id: memory.id,
            created_at: c.services.now(),
          })
          .execute();
        await deps.host.jobs.enqueue({ kind: 'embed', memoryId: memory.id }, { dedupeKey: `embed:${memory.id}` });
      } catch (error) {
        if (!(error instanceof MemoryRefusal)) throw error;
        notes -= 1;
      }
    }
  });
  applied.toolMemory = { notes, documents };
}

const TOOL_RULES = /^(?:(.*)\/)?\.(cursor|windsurf)\/rules\/(.+\.(?:mdc|md))$/;

/** A Cursor / Windsurf rule's frontmatter: its globs and whether it always applies; the text after the block. */
function toolRuleHead(text: string): {
  readonly globs: readonly string[];
  readonly always: boolean;
  readonly body: string;
} {
  const lines = text.split(/\r?\n/);
  if (lines[0]?.trim() !== '---') return { globs: [], always: false, body: text };
  const end = lines.findIndex((line, index) => index > 0 && line.trim() === '---');
  if (end < 0) return { globs: [], always: false, body: text };
  let globs: string[] = [];
  let always = false;
  for (const line of lines.slice(1, end)) {
    const field = /^\s*(globs|alwaysApply|trigger)\s*:\s*(.*)$/.exec(line);
    if (field === null) continue;
    const value = (field[2] ?? '').trim();
    if (field[1] === 'globs')
      globs = value
        .replace(/^\[|\]$/g, '')
        .split(',')
        .map((one) => one.trim().replace(/^["']|["']$/g, ''))
        .filter((one) => one !== '');
    else if (field[1] === 'alwaysApply') always = value === 'true';
    else always ||= value === 'always_on';
  }
  return {
    globs,
    always,
    body: lines
      .slice(end + 1)
      .join('\n')
      .replace(/^\n+/, ''),
  };
}

/** A Cursor / Windsurf rule as a rules file (pure), or null for a path that is not one. */
export function toolRule(
  appDir: string,
  repoPath: string,
  text: string,
): { readonly path: string; readonly text: string } | null {
  const match = TOOL_RULES.exec(repoPath);
  if (match === null) return null;
  const dir = match[1] ?? '';
  const tool = match[2] ?? 'cursor';
  const rest = (match[3] ?? '').replace(/\.mdc$/i, '.md');
  const head = toolRuleHead(text);
  const rebase = (glob: string) => (dir === '' ? glob : `${dir}/${glob.replace(/^\.?\//, '')}`);
  const paths = head.always
    ? dir === ''
      ? null
      : [`${dir}/**`]
    : head.globs.length > 0
      ? head.globs.map(rebase)
      : dir === ''
        ? null
        : [`${dir}/**`];
  const front = paths === null ? '' : `---\npaths: [${paths.map((one) => JSON.stringify(one)).join(', ')}]\n---\n`;
  const name = `${dir === '' ? 'root' : dir.split('/').join('__')}.${rest.split('/').join('__')}`;
  return { path: `${appDir}/rules/${tool}/${name}`, text: `${front}<!-- From ${repoPath}. -->\n${head.body}` };
}

export async function applyToolRules(c: TransferContext, applied: Mutable<ClaudeTransferApplied>): Promise<void> {
  let written = 0;
  for (const repoPath of (await c.tree()).paths.filter((one) => TOOL_RULES.test(one)).slice(0, MAX_TOOL_NOTES)) {
    const raw = await readIfFile(c.project.dir, repoPath);
    if (raw === null || raw.length > MAX_TOOL_NOTE_BYTES) continue;
    const rule = toolRule(appFolder(c), repoPath, raw);
    if (rule === null) continue;
    await writeIfChanged(c.project.dir, rule.path, rule.text);
    written += 1;
  }
  applied.toolRules = written;
}
