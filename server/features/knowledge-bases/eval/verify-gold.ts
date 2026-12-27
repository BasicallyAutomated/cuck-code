/**
 * Checks the gold set against its pinned commit (A5.40; DESIGN § 12.4) and, with `--write-doc-items`, generates the
 * doc-statement items (A37–A43): one CLAUDE.md sentence per named section that names a backticked path existing at
 * the commit, the sentence as the question (the path itself replaced by "this file", so the words do not hand over
 * the answer) and the file as gold.
 *
 *   node server/features/knowledge-bases/eval/verify-gold.ts --repo /home/alex/dev/autohub --set autohub [--write-doc-items]
 *
 * A stale item (a path gone, a symbol no longer a word in its file) is a problem printed by id; the command exits 1.
 */
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { GOLD_FILES, loadGold, type GoldItem, type GoldSet } from './gold.ts';
import { existsAt, resolveCommit, textAt, treeAt } from './git-tree.ts';

/** Whether `word` appears as a whole word in `path` at `commit` (`git grep -w`). */
export function wordAt(repo: string, commit: string, path: string, word: string): boolean {
  return spawnSync('git', ['-C', repo, 'grep', '-q', '-w', '-F', '-e', word, commit, '--', path]).status === 0;
}

/** Every problem of the set at its commit, as `<id>: <what>` (empty: the set holds). */
export function goldProblems(repo: string, set: GoldSet): string[] {
  const problems: string[] = [];
  let commit: string;
  try {
    commit = resolveCommit(repo, set.commit);
  } catch (error) {
    return [`commit ${set.commit}: ${(error as Error).message}`];
  }
  const ids = new Set<string>();
  for (const item of set.items) {
    if (ids.has(item.id)) problems.push(`${item.id}: the id is used twice`);
    ids.add(item.id);
    if (item.gold.length === 0) problems.push(`${item.id}: no gold file`);
    for (const target of [...item.gold, ...(item.hardNegative === undefined ? [] : [item.hardNegative])]) {
      if (!existsAt(repo, commit, target.path)) problems.push(`${item.id}: ${target.path} is not in ${set.commit}`);
      else if (target.symbol !== undefined && !wordAt(repo, commit, target.path, target.symbol))
        problems.push(`${item.id}: ${target.symbol} is not a word in ${target.path}`);
    }
  }
  return problems;
}

/** The CLAUDE.md sections the doc-statement items come from (DESIGN § 12.4, A37–A43). */
export const DOC_SECTIONS = [
  'Uploads',
  'Storage limits',
  'Session lifetime',
  'Access URLs',
  'Module icons',
  'Task graphs',
  'Network Drives',
] as const;

const PATHISH = /`([A-Za-z0-9_./@[\]()-]+\/[A-Za-z0-9_.@[\]()-]+\.[a-z]{1,5})`/g;

/** A path as CLAUDE.md writes it (often relative to the server's src) resolved to the ONE tracked file it names. */
function resolvePath(paths: readonly string[], written: string): string | null {
  if (paths.includes(written)) return written;
  const matches = paths.filter((path) => path.endsWith(`/${written}`));
  return matches.length === 1 ? (matches[0] ?? null) : null;
}

/** The doc-statement items of `CLAUDE.md` at `commit`, first qualifying sentence per section. */
export function docItems(repo: string, commit: string, firstId: number): GoldItem[] {
  const doc = textAt(repo, commit, 'CLAUDE.md');
  if (doc === null) return [];
  const paths = treeAt(repo, commit).map((file) => file.path);
  const items: GoldItem[] = [];
  for (const name of DOC_SECTIONS) {
    const start = doc.search(new RegExp(`^#{2,4} [^\\n]*${name}`, 'm'));
    if (start < 0) continue;
    // The section's text: after its heading line, up to the next heading of level 2 or 3.
    const rest = doc.slice(doc.indexOf('\n', start) + 1);
    const end = rest.search(/^#{2,3} /m);
    const section = end < 0 ? rest : rest.slice(0, end);
    const sentences = section
      .replace(/\n(?!\n)/g, ' ')
      .split(/(?<=[.!?])\s+|\n+/)
      .map((sentence) => sentence.replace(/^[-*>|\s]+/, '').trim());
    for (const sentence of sentences) {
      const found = [...sentence.matchAll(PATHISH)]
        .map((match) => ({ written: match[1] ?? '', path: resolvePath(paths, match[1] ?? '') }))
        .find((hit) => hit.path !== null);
      if (found?.path === undefined || found.path === null) continue;
      const question = sentence
        .replaceAll(`\`${found.written}\``, 'this file')
        .replace(/\*\*/g, '')
        .replace(/\s+/g, ' ')
        .trim();
      if (question.length < 40) continue;
      items.push({
        id: `A${String(firstId + items.length).padStart(2, '0')}`,
        question: `${question} (${name})`,
        gold: [{ path: found.path }],
        scope: { systems: [], match: 'any' },
        kind: 'doc-statement',
      });
      break;
    }
  }
  return items;
}

const isMain = process.argv[1] !== undefined && import.meta.url.endsWith(process.argv[1].split('/').at(-1) ?? '');
if (isMain) {
  const { values } = parseArgs({
    options: {
      repo: { type: 'string' },
      set: { type: 'string' },
      'write-doc-items': { type: 'boolean', default: false },
    },
  });
  const repo = values.repo ?? '';
  const name = values.set ?? '';
  const set = loadGold(name);
  if (values['write-doc-items']) {
    const kept = set.items.filter((item) => item.kind !== 'doc-statement');
    const added = docItems(repo, resolveCommit(repo, set.commit), kept.length + 1);
    const next: GoldSet = { ...set, items: [...kept, ...added] };
    const file = GOLD_FILES[name];
    if (file !== undefined) writeFileSync(file, `${JSON.stringify(next, null, 2)}\n`);
    console.log(
      `verify-gold: ${String(added.length)} doc-statement items written (${added.map((i) => i.id).join(', ')})`,
    );
  }
  const problems = goldProblems(repo, loadGold(name));
  for (const problem of problems) console.log(`  ${problem}`);
  console.log(
    `verify-gold ${name}: ${String(loadGold(name).items.length)} items, ${String(problems.length)} problem(s)`,
  );
  process.exit(problems.length === 0 ? 0 : 1);
}
