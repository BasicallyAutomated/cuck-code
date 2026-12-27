/**
 * Builds the system map (docs/map/) for a repository tree and writes it, or reports what is stale. `pnpm docs:gen`
 * and `pnpm check:docs` call it for this repository; the generators run it as a child process on the tree they
 * changed (a fresh module graph: the manifests they just wrote are imported anew).
 *
 * Usage: node scripts/map/build.ts [--root <dir>] [--check]
 */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { formatForRepo } from '../lib/format.ts';
import { REPO_ROOT } from '../lib/paths.ts';
import { cardPath, CARDS_DIR, replaceCardRegion } from './card.ts';
import { collectMap } from './collect.ts';
import { cardText, renderIndexes } from './render.ts';
import { Repo } from './repo.ts';

export interface MapFiles {
  /** Repo-relative path → the formatted content it must have. */
  readonly files: ReadonlyMap<string, string>;
  /** Cards of features that no longer exist. */
  readonly orphans: readonly string[];
  readonly errors: readonly string[];
}

/** Every file of the map as it should be, from the tree at `root`. */
export async function buildMap(root: string = REPO_ROOT): Promise<MapFiles> {
  const repo = new Repo(root);
  const model = await collectMap(root);
  const files = new Map<string, string>();
  const errors: string[] = [];
  const cards = new Map<string, string>();
  for (const feature of model.features) {
    const file = cardPath(feature.id);
    const existing = repo.exists(file) ? repo.read(file) : null;
    const text = cardText(existing, feature, model, (base, body) => {
      const result = replaceCardRegion(base, body);
      if (result.error !== null) errors.push(`${file}: ${result.error}`);
      return result.text;
    });
    cards.set(feature.id, text);
    files.set(file, await formatForRepo(file, text));
  }
  for (const [file, text] of renderIndexes(model, cards)) files.set(file, await formatForRepo(file, text));
  const ids = new Set(model.features.map((feature) => feature.id));
  const orphans = repo
    .files(CARDS_DIR)
    .filter((file) => file.endsWith('.md') && !ids.has(path.posix.basename(file, '.md')));
  return { files, orphans, errors };
}

/** The first line where `actual` and `expected` differ, for a precise stale message. */
function firstDifference(actual: string, expected: string): string {
  const a = actual.split('\n');
  const b = expected.split('\n');
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    if (a[index] !== b[index]) {
      const shown = (line: string | undefined): string =>
        line === undefined ? '(end of file)' : JSON.stringify(line.slice(0, 100));
      return `line ${String(index + 1)}: the code says ${shown(b[index])}, the file has ${shown(a[index])}`;
    }
  }
  return 'the files differ';
}

/** Writes the map (or, with `check`, lists what is stale). Answers the problems found. */
export async function syncMap(root: string = REPO_ROOT, { check = false, log = console.log } = {}): Promise<string[]> {
  const repo = new Repo(root);
  const { files, orphans, errors } = await buildMap(root);
  const problems = [...errors];
  for (const [file, content] of files) {
    const current = repo.exists(file) ? repo.read(file) : null;
    if (current === content) continue;
    if (check) {
      problems.push(
        current === null ? `${file} is missing` : `${file} is stale (${firstDifference(current, content)})`,
      );
    } else {
      mkdirSync(path.dirname(repo.abs(file)), { recursive: true });
      writeFileSync(repo.abs(file), content);
      log(`docs-gen: ${current === null ? 'created' : 'updated'} ${file}`);
    }
  }
  for (const orphan of orphans) {
    if (check)
      problems.push(
        `${orphan} is the card of a feature that is not in FEATURE_REGISTRY (src/app/features/manifests.ts)`,
      );
    else {
      rmSync(repo.abs(orphan));
      log(`docs-gen: removed ${orphan} (no such feature)`);
    }
  }
  return problems;
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: { root: { type: 'string', default: REPO_ROOT }, check: { type: 'boolean', default: false } },
    strict: true,
  });
  const problems = await syncMap(path.resolve(values.root), { check: values.check });
  if (problems.length > 0) {
    console.error(`map: ${problems.join('\n  ')}\nRun \`pnpm docs:gen\` and commit.`);
    process.exit(1);
  }
}

if (import.meta.main) await main();
