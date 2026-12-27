/**
 * Feature-tagged doc passages: prose that only holds while a feature ships (its files as examples, its recipe, its
 * row in a table). Three markers, all HTML comments (invisible when rendered):
 *
 *   <!-- feature-file: lab -->      as the FIRST line of a file: the whole file is the feature's (its recipe)
 *   <!-- feature: calendar -->      ALONE on a line: opens a block, closed by a line `<!-- /feature -->`
 *   … text <!-- feature: lab -->    at the end of a line with other text: that one line (a table row, a list item)
 *
 * `pnpm check:docs` skips tagged passages of features that are not in config/features.ts (their files may be
 * gone), and `pnpm feature:remove <id>` deletes the id's passages (and its files) and prints what it removed.
 * Tag only what names the feature; keep the rule beside it untagged, so removal leaves the rule standing.
 */

const OPEN = /^\s*<!--\s*feature:\s*([\w-]+)\s*-->\s*$/;
const CLOSE = /^\s*<!--\s*\/feature\s*-->\s*$/;
const INLINE = /<!--\s*feature:\s*([\w-]+)\s*-->/;
const FILE = /^\s*<!--\s*feature-file:\s*([\w-]+)\s*-->\s*$/;

/** The feature a whole file belongs to (its first line is `<!-- feature-file: <id> -->`), or null. */
export function fileFeature(text: string): string | null {
  const first = text.split('\n', 1)[0] ?? '';
  return FILE.exec(first)?.[1] ?? null;
}

/**
 * For each line (0-based), the feature id it belongs to, or null. Block markers belong to their block. Throws on
 * a block left open, a stray close or a nested block, naming the line, so a broken tag cannot hide prose.
 */
export function lineFeatures(text: string, file = 'markdown'): (string | null)[] {
  const lines = text.split('\n');
  const whole = fileFeature(text);
  if (whole !== null) return lines.map(() => whole);
  const owners: (string | null)[] = [];
  let open: { id: string; line: number } | null = null;
  let fence: string | null = null;
  for (const [index, line] of lines.entries()) {
    // Markers inside fenced code or inline code are examples of the syntax, not tags.
    const fenceMark = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (fenceMark !== undefined) {
      if (fence === null) fence = fenceMark;
      else if (fenceMark.startsWith(fence)) fence = null;
    }
    if (fence !== null || fenceMark !== undefined) {
      owners.push(open?.id ?? null);
      continue;
    }
    const opening = OPEN.exec(line)?.[1];
    if (opening !== undefined) {
      if (open !== null) {
        throw new Error(
          `${file}:${String(index + 1)}: feature block inside the block opened on line ${String(open.line)}`,
        );
      }
      open = { id: opening, line: index + 1 };
      owners.push(opening);
    } else if (CLOSE.test(line)) {
      if (open === null) throw new Error(`${file}:${String(index + 1)}: <!-- /feature --> without an open block`);
      owners.push(open.id);
      open = null;
    } else {
      owners.push(open?.id ?? INLINE.exec(line.replace(/`[^`]*`/g, ''))?.[1] ?? null);
    }
  }
  if (open !== null) throw new Error(`${file}:${String(open.line)}: feature block never closed (<!-- /feature -->)`);
  return owners;
}

export interface FeatureStrip {
  /** The text without the feature's passages; null when the whole file is the feature's (delete it). */
  readonly text: string | null;
  /** 1-based line numbers removed (in the original text). */
  readonly removed: readonly number[];
}

/** Removes every passage tagged with `id` (block markers included). */
export function stripFeature(text: string, id: string, file = 'markdown'): FeatureStrip {
  if (fileFeature(text) === id) return { text: null, removed: [] };
  const owners = lineFeatures(text, file);
  const removed: number[] = [];
  const kept = text.split('\n').filter((_line, index) => {
    if (owners[index] !== id) return true;
    removed.push(index + 1);
    return false;
  });
  return { text: removed.length === 0 ? text : kept.join('\n'), removed };
}

/** `1-3, 7` from `[1, 2, 3, 7]`. */
export function lineRanges(lines: readonly number[]): string {
  const ranges: string[] = [];
  for (let index = 0; index < lines.length;) {
    const start = lines[index] ?? 0;
    let end = start;
    while (lines[index + 1] === end + 1) {
      end += 1;
      index += 1;
    }
    ranges.push(start === end ? String(start) : `${String(start)}-${String(end)}`);
    index += 1;
  }
  return ranges.join(', ');
}
