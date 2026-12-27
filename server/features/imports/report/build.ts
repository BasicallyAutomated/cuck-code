/**
 * Builds the import report (A2d.7; DESIGN.md § Legacy project import, step 6) from what the pipeline produced: `/init`'s
 * plan (the brief, module map, glossary, onboarding page, proven commands, the instructions file when there is none,
 * the guards), the analysis subagents' answers, and the secret scan's findings. One section each:
 *
 *   brief         the brief and the module map (/init's documents and the architect's)
 *   instructions  the instructions reader's text, /init's instructions file and its proposed guards
 *   memories      the memory miner's proposals (personal ones become the importer's own)
 *   done          the commands /init proved and the build prover's definition of done
 *   tasks         proposed Plan tasks (none is created by accepting: they are recorded for the project's link)
 *   secrets       what the scan moved into the store (dropping the section takes them out of the store again)
 *   skills        skills and subagent roles converted from other tools' files
 *   hooks         hooks and MCP servers, listed for review: accepting switches nothing on
 *
 * A RE-IMPORT (A2d.8) proposes only what differs: an entry whose id and content are the same as in the report before is
 * counted as `unchanged` and left out; same id, other content is `changed`; anything else is `new`. A memory the
 * project already got from an earlier import is left out the same way.
 */
import { createHash } from 'node:crypto';
import type { InitProposal } from '@cuckcode/agent-runtime';
import {
  CODE_IMPORT_SECTION_KEYS,
  type CodeImportReport,
  type CodeImportSecretFinding,
} from '../../../../src/api/contract/index.ts';
import type { AnalysisOutputs } from '../analysis/types.ts';
import type { EntryTarget, SectionKey, StoredEntry, StoredReport, StoredSection } from './types.ts';

/** Where accepted AI material lands in the project (beside /init's own knowledge documents in the data folder). */
export const importKnowledgeDir = (dataFolder: string): string => `${dataFolder}/knowledge/import`;

const notesOf = (dataFolder: string): Readonly<Record<SectionKey, string>> => ({
  brief: `Accepting writes these documents into the project’s knowledge (${dataFolder}/knowledge).`,
  instructions: 'Accepting writes the new instructions; the project’s own instruction files are kept as they are.',
  memories: 'Accepting saves these as memories of the project (personal ones as yours only).',
  done: 'Accepting records the definition of done in the project’s knowledge.',
  tasks: 'Accepting records these as proposed tasks; none is created until it is linked to a Plan.',
  secrets: 'These were moved into the project’s secrets. Dropping this section deletes them from the store.',
  skills: 'Accepting records the converted skills and roles in the project’s knowledge.',
  hooks: 'Listed for review only: accepting switches no hook on and connects no server.',
});

const hashOf = (...parts: readonly (string | null)[]): string =>
  createHash('sha256')
    .update(parts.map((part) => part ?? '').join('\u0000'))
    .digest('hex')
    .slice(0, 32);

interface Draft {
  readonly section: SectionKey;
  readonly id: string;
  readonly title: string;
  readonly body: string;
  readonly source: string | null;
  readonly target: EntryTarget;
  readonly memory: StoredEntry['memory'];
}

function drafts(
  init: InitProposal,
  outputs: AnalysisOutputs,
  secrets: readonly CodeImportSecretFinding[],
  dataFolder: string,
): Draft[] {
  const file = (name: string): EntryTarget => ({ kind: 'file', path: `${importKnowledgeDir(dataFolder)}/${name}` });
  const out: Draft[] = [];
  const add = (draft: Omit<Draft, 'memory'> & { readonly memory?: StoredEntry['memory'] }) =>
    out.push({ memory: null, ...draft });
  for (const item of init.items) {
    const target: EntryTarget = item.path === null ? { kind: 'record' } : { kind: 'file', path: item.path };
    const body = item.content ?? item.invariant?.why ?? item.tripwire?.memoryText ?? '';
    const section: SectionKey =
      item.kind === 'commands' ? 'done' : item.kind === 'instructions' || item.path === null ? 'instructions' : 'brief';
    add({ section, id: item.id, title: item.title, body, source: item.path, target });
  }
  const architect = outputs.architect;
  if (architect !== undefined) {
    add({
      section: 'brief',
      id: 'ai:brief',
      title: 'Project brief',
      body: architect.brief,
      source: null,
      target: file('brief.md'),
    });
    if (architect.modules.length > 0) {
      const body = architect.modules.map((module) => `- \`${module.path}\`: ${module.purpose}`).join('\n');
      add({ section: 'brief', id: 'ai:modules', title: 'Modules', body, source: null, target: file('modules.md') });
    }
  }
  // One entry per folder: a folder's instructions stay that folder's (the root's keep their old id and file).
  for (const folder of outputs.instructions?.folders ?? []) {
    const root = folder.dir === '';
    add({
      section: 'instructions',
      id: root ? 'ai:instructions' : `ai:instructions:${folder.dir}`,
      title: root ? 'Project instructions' : `Instructions for ${folder.dir}/`,
      body: folder.instructions,
      source: folder.sources.join(', ') || null,
      target: file(root ? 'instructions.md' : `instructions/${folder.dir.split('/').join('__')}.md`),
    });
  }
  for (const memory of outputs.memories?.memories ?? []) {
    add({
      section: 'memories',
      id: `memory:${hashOf(memory.kind, memory.text, String(memory.personal))}`,
      title: memory.kind,
      body: memory.text,
      source: memory.source,
      target: { kind: 'memory' },
      memory: { kind: memory.kind, confidence: memory.confidence, personal: memory.personal },
    });
  }
  const build = outputs.build;
  if (build !== undefined && build.definitionOfDone.length > 0) {
    const body = [
      ...build.definitionOfDone.map((line) => `- \`${line}\``),
      ...(build.notes === '' ? [] : ['', build.notes]),
    ];
    add({
      section: 'done',
      id: 'ai:done',
      title: 'Definition of done',
      body: body.join('\n'),
      source: null,
      target: file('definition-of-done.md'),
    });
  }
  for (const task of outputs.tasks?.tasks ?? []) {
    add({
      section: 'tasks',
      id: `task:${hashOf(task.title)}`,
      title: task.title,
      body: task.detail,
      source: task.source,
      target: file('tasks.md'),
    });
  }
  for (const finding of secrets) {
    add({
      section: 'secrets',
      id: `secret:${finding.name}:${finding.foundAt}`,
      title: finding.name,
      body: `${finding.rule}, ${finding.action}, ${finding.status}`,
      source: finding.foundAt,
      target: { kind: 'secret', name: finding.name },
    });
  }
  const converter = outputs.converter;
  for (const skill of converter?.skills ?? []) {
    add({
      section: 'skills',
      id: `skill:${skill.name}`,
      title: skill.name,
      body: skill.body,
      source: skill.source,
      target: file('skills.md'),
    });
  }
  for (const role of converter?.roles ?? []) {
    add({
      section: 'skills',
      id: `role:${role.name}`,
      title: role.name,
      body: role.description,
      source: role.source,
      target: file('roles.md'),
    });
  }
  for (const hook of converter?.hooks ?? []) {
    add({
      section: 'hooks',
      id: `hook:${hashOf(hook.event, hook.command)}`,
      title: hook.event,
      body: hook.command,
      source: hook.source,
      target: file('hooks.md'),
    });
  }
  for (const server of converter?.mcpServers ?? []) {
    add({
      section: 'hooks',
      id: `mcp:${server.name}`,
      title: server.name,
      body: 'MCP server (a suggestion, not connected)',
      source: server.source,
      target: file('hooks.md'),
    });
  }
  return out;
}

export interface BuildInput {
  /** The project data folder (the config's PROJECT_FOLDER). */
  readonly dataFolder: string;
  readonly init: InitProposal;
  readonly outputs: AnalysisOutputs;
  readonly secrets: readonly CodeImportSecretFinding[];
  /** The report of the item this one re-imports, or null on a first import. */
  readonly previous: StoredReport | null;
  /** Memory proposals the project already took from an earlier import. */
  readonly knownMemories: ReadonlySet<string>;
  readonly files: CodeImportReport['files'];
}

export function buildReport(input: BuildInput): StoredReport {
  const hashes: Record<string, string> = {};
  const sections = new Map<SectionKey, { entries: StoredEntry[]; unchanged: number }>(
    CODE_IMPORT_SECTION_KEYS.map((key) => [key, { entries: [], unchanged: 0 }]),
  );
  for (const draft of drafts(input.init, input.outputs, input.secrets, input.dataFolder)) {
    const hash = hashOf(draft.title, draft.body, draft.source);
    const bucket = sections.get(draft.section);
    if (bucket === undefined || hashes[draft.id] !== undefined) continue;
    hashes[draft.id] = hash;
    const before = input.previous?.hashes[draft.id];
    if (before === hash || (draft.target.kind === 'memory' && input.knownMemories.has(draft.id))) {
      bucket.unchanged++;
      continue;
    }
    const { section: _section, ...entry } = draft;
    bucket.entries.push({ ...entry, hash, change: before === undefined ? 'new' : 'changed' });
  }
  const notes = notesOf(input.dataFolder);
  const stored: StoredSection[] = CODE_IMPORT_SECTION_KEYS.map((key) => {
    const bucket = sections.get(key) ?? { entries: [], unchanged: 0 };
    return {
      key,
      // A section with nothing to review needs no decision.
      decision: bucket.entries.length === 0 ? 'accepted' : 'pending',
      entries: bucket.entries,
      unchanged: bucket.unchanged,
      note: notes[key],
      accepted: [],
    };
  });
  return { files: input.files, sections: stored, hashes };
}

/** The report as its starter reads it (targets and hashes are the server's own). */
export function reportView(
  ids: {
    readonly importId: string;
    readonly itemId: string;
    readonly projectId: string | null;
    readonly name: string;
    readonly reimportOf: string | null;
  },
  analysis: CodeImportReport['analysis'],
  report: StoredReport,
): CodeImportReport {
  const sections = report.sections.map((section) => ({
    key: section.key,
    decision: section.decision,
    unchanged: section.unchanged,
    note: section.note,
    entries: section.entries.map(({ target: _target, hash: _hash, ...entry }) => entry),
  }));
  return {
    ...ids,
    files: report.files,
    analysis,
    sections,
    live: sections.every((section) => section.decision !== 'pending'),
  };
}
