/**
 * The generators keep the system map (docs/map/) true: new:feature writes the new tab's card (its hand-written block
 * a TODO the docs gate rejects until it is written) and a backend `gap` line for its API; feature:remove deletes the
 * API's backend line (the card goes with the feature's tagged docs). After their files are written, each regenerates
 * the derived docs (the map's indexes and cards, the bible's tables, the hand-off scorecard) in a child process: a
 * fresh module graph that imports the manifests and contracts they just wrote.
 */
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { GenError } from './names.ts';

export const BACKEND_FILE = 'scripts/map/backend.ts';
export const BACKEND_ANCHOR = 'backend-checklists';

/** The backend line a new API starts with: a gap until someone lists the server's work. */
export const backendGapLine = (apiName: string, title: string): string =>
  `${apiName}: { gap: 'What a server must do for ${title.replaceAll("'", '’')} beyond storing it: not written down yet.' },`;

/** `text` without the `apiName` entry of BACKEND_CHECKLISTS (one line, or a block up to its closing `},`). */
export function removeBackendEntry(text: string, apiName: string): string {
  const lines = text.split('\n');
  const start = lines.findIndex((line) => new RegExp(`^(\\s*)${apiName}: \\{`).test(line));
  if (start < 0) return text;
  const indent = /^\s*/.exec(lines[start] ?? '')?.[0] ?? '';
  let end = start;
  if (!/\},\s*$/.test(lines[start] ?? '')) {
    end = lines.findIndex((line, index) => index > start && line === `${indent}},`);
    if (end < 0) throw new GenError(`${BACKEND_FILE}: the ${apiName} entry has no closing "${indent}}," line`);
  }
  lines.splice(start, end - start + 1);
  return lines.join('\n');
}

const quoted = (line: string): string => /'([^']+)'/.exec(line)?.[1] ?? '';

/** The `gap` an API's entry becomes when every recipe section that listed its server's work was deleted. */
const lostChecklistGap = (indent: string, apiName: string): string =>
  `${indent}${apiName}: { gap: 'Its backend checklist was in the docs of a removed tab: write it down again.' },`;

/**
 * `text` without the checklist references into `deleted` docs: a tab's own recipe (a feature-file doc) goes with the
 * tab, while its API may stay because other code calls it. An entry left with no checklist becomes a `gap`.
 */
export function pruneBackendChecklists(text: string, deleted: readonly string[]): string {
  if (deleted.length === 0) return text;
  const gone = (ref: string): boolean => deleted.includes(ref.split('#')[0] ?? ref);
  const lines = text.split('\n');
  const out: string[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? '';
    const single = /^(\s*)(\w+): \{ checklists: \[(.*)\] \},$/.exec(line);
    if (single !== null) {
      const [, indent = '', apiName = '', list = ''] = single;
      const refs = [...list.matchAll(/'([^']+)'/g)].map((match) => match[1] ?? '');
      const kept = refs.filter((ref) => !gone(ref));
      if (kept.length === refs.length) out.push(line);
      else if (kept.length === 0) out.push(lostChecklistGap(indent, apiName));
      else out.push(`${indent}${apiName}: { checklists: [${kept.map((ref) => `'${ref}'`).join(', ')}] },`);
      continue;
    }
    const block = /^(\s*)(\w+): \{$/.exec(line);
    const end = block === null ? -1 : lines.findIndex((other, at) => at > index && other === `${block[1] ?? ''}},`);
    if (block === null || end < 0) {
      out.push(line);
      continue;
    }
    // The block's references: one per line, or all on its `checklists: [...]` line.
    const body = lines.slice(index + 1, end).map((other) => {
      const inline = /^(\s*)checklists: \[(.*)\],$/.exec(other);
      if (inline === null) return other;
      const kept = [...(inline[2] ?? '').matchAll(/'([^']+)'/g)]
        .map((match) => match[1] ?? '')
        .filter((ref) => !gone(ref));
      return kept.length === 0 ? '' : `${inline[1] ?? ''}checklists: [${kept.map((ref) => `'${ref}'`).join(', ')}],`;
    });
    const kept = body.filter((other) => other !== '' && !(/^\s*'[^']+',$/.test(other) && gone(quoted(other))));
    if (kept.join('\n') === lines.slice(index + 1, end).join('\n')) {
      out.push(line);
      continue;
    }
    const refsLeft = kept.some((other) => /^\s*'[^']+',$/.test(other) || /checklists: \[.+\],$/.test(other));
    if (refsLeft) out.push(line, ...kept, lines[end] ?? '');
    else out.push(lostChecklistGap(block[1] ?? '', block[2] ?? ''));
    index = end;
  }
  return out.join('\n');
}

/** Regenerates the derived docs of the tree at `root` (`pnpm docs:gen` there), printing what it changed. */
export function refreshDocs(root: string, log: (line: string) => void): void {
  const result = spawnSync(process.execPath, [path.join(root, 'scripts/docs-gen.ts')], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  });
  for (const line of result.stdout.split('\n').filter(Boolean)) log(line);
  if (result.status !== 0) {
    throw new GenError(
      `the files were written, but regenerating the docs failed (run \`pnpm docs:gen\` to see why):\n${result.stderr.trim()}`,
    );
  }
}
