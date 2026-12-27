/** The documents `/init` writes, assembled from the repo map and the proven commands (no model needed). */
import type { RepoIndex } from '../repo-map/types.ts';
import { moduleMapText } from '../repo-map/query.ts';
import type { ProjectFolders } from '../project-folders.ts';
import { definitionOfDone, type ProvenCommand } from './commands.ts';

/** The documents `/init` writes, in the project's data folder. */
export const knowledgePaths = (folders: ProjectFolders) =>
  ({
    brief: `${folders.knowledgeDir}/brief.md`,
    moduleMap: `${folders.knowledgeDir}/module-map.md`,
    glossary: `${folders.knowledgeDir}/glossary.md`,
    commands: `${folders.knowledgeDir}/commands.md`,
    onboarding: `${folders.knowledgeDir}/onboarding.md`,
  }) as const;

/** Existing instruction files `/init` reads and keeps byte-identical (the app's own rules file included). */
export const instructionFiles = (folders: ProjectFolders): readonly string[] => [
  'CLAUDE.md',
  'AGENTS.md',
  '.cursorrules',
  folders.rulesFile,
  'GEMINI.md',
];

export function isInstructionFile(path: string, folders: ProjectFolders): boolean {
  const base = path.slice(path.lastIndexOf('/') + 1);
  return instructionFiles(folders).includes(path) || base === 'CLAUDE.md' || base === 'AGENTS.md';
}

function languageCounts(index: RepoIndex): string {
  const counts = new Map<string, number>();
  for (const file of index.files)
    if (file.language !== null) counts.set(file.language, (counts.get(file.language) ?? 0) + 1);
  return (
    [...counts]
      .sort((a, b) => b[1] - a[1])
      .map(([language, count]) => `${language} (${String(count)} files)`)
      .join(', ') || 'no source files recognized'
  );
}

export function briefDocument(
  name: string,
  index: RepoIndex,
  commands: readonly ProvenCommand[],
  kept: readonly string[],
): string {
  const done = definitionOfDone(commands);
  return [
    `# ${name}: architecture brief`,
    '',
    'Assembled by `/init` from the repo map and commands it ran. Edit freely: a refresh proposes changes and never overwrites your edits.',
    '',
    `- Languages: ${languageCounts(index)}`,
    `- Modules: ${String(index.modules.length)}`,
    `- Instruction files kept as they were: ${kept.length === 0 ? 'none found' : kept.join(', ')}`,
    `- Definition of done: ${done.length === 0 ? 'no command was proven yet' : done.map((c) => `\`${c}\``).join(', ')}`,
    '',
    '## Modules',
    '',
    moduleMapText(index),
    '',
  ].join('\n');
}

export function moduleMapDocument(index: RepoIndex): string {
  const lines = ['# Module map', '', moduleMapText(index), '', '## Who uses whom', ''];
  for (const edge of index.edges) {
    lines.push(`- ${edge.from} → ${edge.to} (${edge.via.path}:${String(edge.via.line)})`);
  }
  return `${lines.join('\n')}\n`;
}

/** Exported types and classes, a few per module: the nouns a newcomer will meet. */
export function glossaryDocument(index: RepoIndex): string {
  const lines = [
    '# Glossary',
    '',
    'Exported types and classes, by module. A name is here because the code declares it, not because anyone defined it.',
    '',
  ];
  const perModule = new Map<string, string[]>();
  for (const file of index.files) {
    for (const symbol of file.symbols) {
      if (!symbol.exported || symbol.name.length < 4) continue;
      if (
        symbol.kind !== 'class' &&
        symbol.kind !== 'interface' &&
        symbol.kind !== 'type' &&
        symbol.kind !== 'struct' &&
        symbol.kind !== 'trait'
      )
        continue;
      const list = perModule.get(file.module) ?? [];
      if (list.length < 5) list.push(`- \`${symbol.name}\` (${symbol.kind}), ${symbol.path}:${String(symbol.line)}`);
      perModule.set(file.module, list);
    }
  }
  for (const [module, entries] of [...perModule].sort((a, b) => a[0].localeCompare(b[0]))) {
    lines.push(`## ${module}`, '', ...entries, '');
  }
  return lines.join('\n');
}

export function commandsDocument(commands: readonly ProvenCommand[]): string {
  const lines = ['# Commands', '', 'Each was run once in a sandbox with no network. Proven means it exited 0.', ''];
  for (const command of commands) {
    const state = command.proven ? 'proven' : `not proven${command.note === null ? '' : `: ${command.note}`}`;
    lines.push(`- ${command.purpose}: \`${command.command}\` (${command.source}), ${state}`);
  }
  return `${lines.join('\n')}\n`;
}

export function onboardingDocument(name: string, index: RepoIndex, commands: readonly ProvenCommand[]): string {
  const run = commands.filter((c) => c.proven && c.purpose === 'dev').map((c) => c.command);
  return [
    `# Welcome to ${name}`,
    '',
    '1. Read the brief (`brief.md`) and the module map.',
    `2. The code is in ${String(index.modules.length)} modules; start with the one you will change.`,
    `3. Check your work with: ${
      definitionOfDone(commands)
        .map((c) => `\`${c}\``)
        .join(', ') || 'no proven command yet'
    }.`,
    run.length > 0 ? `4. Run it with: ${run.map((c) => `\`${c}\``).join(', ')}.` : '',
    '',
  ].join('\n');
}

/** A new sub-instruction file for a module that has none. */
export function moduleInstructions(module: string, index: RepoIndex): string {
  const files = index.files.filter((file) => file.module === module);
  const exported = files.flatMap((file) => file.symbols.filter((s) => s.exported)).slice(0, 10);
  const users = index.edges.filter((edge) => edge.to === module).map((edge) => edge.from);
  return [
    `# ${module}`,
    '',
    `${String(files.length)} files. Written by \`/init\` from the repo map: replace the guesses with what only you know.`,
    '',
    `- Used by: ${users.length === 0 ? 'nothing else in this repo' : users.join(', ')}`,
    `- Main exports: ${exported.map((s) => `\`${s.name}\``).join(', ') || 'none found'}`,
    '',
  ].join('\n');
}
