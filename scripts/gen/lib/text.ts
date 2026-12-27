/**
 * Deterministic text edits for the generators: insert at `@gen:<name>` anchor comments, add/remove list entries,
 * named imports, string-array items and markdown table rows. Every edit either applies exactly or throws a GenError
 * naming the file and what it expected, so a generator never half-edits a file it does not understand.
 */
import { GenError } from './names.ts';

const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The line holding `@gen:<name>` (as `// @gen:x`, `{/* @gen:x *\/}` or `<!-- @gen:x -->`). */
function anchorPattern(name: string): RegExp {
  return new RegExp(`@gen:${escape(name)}(?![\\w:-])`);
}

export function hasAnchor(text: string, name: string): boolean {
  return anchorPattern(name).test(text);
}

/**
 * Inserts `block` (one or more lines) right BEFORE the anchor line, each non-empty line indented like the anchor.
 * The anchor stays, so the next insertion lands after this one: entries keep the order they were added in.
 */
export function insertAtAnchor(text: string, name: string, block: string, file: string): string {
  const lines = text.split('\n');
  const pattern = anchorPattern(name);
  const hits = lines.flatMap((line, index) => (pattern.test(line) ? [index] : []));
  if (hits.length !== 1) {
    throw new GenError(
      `${file}: expected exactly one \`@gen:${name}\` anchor comment, found ${String(hits.length)}. ` +
        'Restore it (see git history) or make this edit by hand.',
    );
  }
  const at = hits[0] ?? 0;
  const indent = /^\s*/.exec(lines[at] ?? '')?.[0] ?? '';
  const inserted = block.split('\n').map((line) => (line === '' ? '' : indent + line));
  lines.splice(at, 0, ...inserted);
  return lines.join('\n');
}

export interface Removal {
  readonly text: string;
  readonly count: number;
}

/** Removes every line for which `match` is true. */
export function removeLines(text: string, match: (line: string) => boolean): Removal {
  const lines = text.split('\n');
  const kept = lines.filter((line) => !match(line));
  return { text: kept.join('\n'), count: lines.length - kept.length };
}

/**
 * A list entry naming `identifier`, alone on its line: `  name,`, `  ...name,`, `  ...name(mock),`,
 * `  key: name,` or `  'key': name,`.
 */
export function isListEntryOf(line: string, identifier: string): boolean {
  const id = escape(identifier);
  return new RegExp(`^\\s*(?:(?:'[^']+'|[\\w$]+):\\s*)?(?:\\.\\.\\.)?${id}(?:\\([^()]*\\))?,\\s*$`).test(line);
}

interface ImportMatch {
  readonly start: number;
  readonly end: number;
  readonly typeOnly: boolean;
  readonly names: readonly string[];
}

/** Every `import { … } from '<specifier>';` statement (single or multi-line) in `text`. */
function namedImports(text: string, specifier: string): ImportMatch[] {
  const pattern = new RegExp(`^import\\s+(type\\s+)?\\{([^}]*)\\}\\s+from\\s+'${escape(specifier)}';[ \\t]*\\n?`, 'gm');
  return [...text.matchAll(pattern)].map((match) => ({
    start: match.index,
    end: match.index + match[0].length,
    typeOnly: match[1] !== undefined,
    names: (match[2] ?? '')
      .split(',')
      .map((part) => part.trim())
      .filter((part) => part !== ''),
  }));
}

/** The LOCAL names a statement binds (`a as b` → b, `type X` → X). */
function localName(entry: string): string {
  const parts = entry.replace(/^type\s+/, '').split(/\s+as\s+/);
  return (parts[1] ?? parts[0] ?? '').trim();
}

/**
 * Removes every named import from `specifier` (and `export * from '<specifier>';`), returning the local names
 * they bound, so the caller can remove the list entries that used them.
 */
export function removeImportsFrom(
  text: string,
  specifier: string,
): { readonly text: string; readonly names: string[] } {
  const names: string[] = [];
  let result = text;
  for (const match of namedImports(text, specifier).reverse()) {
    names.push(...match.names.map(localName));
    result = result.slice(0, match.start) + result.slice(match.end);
  }
  const reexport = new RegExp(`^export \\* from '${escape(specifier)}';[ \\t]*\\n`, 'gm');
  result = result.replace(reexport, '');
  return { text: result, names };
}

/**
 * Makes `name` importable from `specifier`: added to an existing `import { … } from '<specifier>'` (as `type name`
 * inside a value import when `typeOnly`), else a new import statement after the last one. Names stay sorted.
 */
export function ensureImport(text: string, specifier: string, name: string, typeOnly = false): string {
  const imports = namedImports(text, specifier);
  if (imports.some((match) => match.names.map(localName).includes(name))) return text;
  const match = imports.find((candidate) => candidate.typeOnly === typeOnly) ?? imports.find((c) => !c.typeOnly);
  if (match === undefined) {
    const lines = text.split('\n');
    const last = lines.findLastIndex((line) => /^import .*;$|^\} from '.*';$/.test(line));
    lines.splice(last + 1, 0, `import ${typeOnly ? 'type ' : ''}{ ${name} } from '${specifier}';`);
    return lines.join('\n');
  }
  const entry = typeOnly && !match.typeOnly ? `type ${name}` : name;
  // Existing names keep their order (removing the name again restores the statement exactly).
  const at = match.names.findIndex((existing) => localName(existing).toLowerCase() > name.toLowerCase());
  const sorted = at < 0 ? [...match.names, entry] : match.names.toSpliced(at, 0, entry);
  const keyword = match.typeOnly ? 'type ' : '';
  const statement = `import ${keyword}{\n${sorted.map((item) => `  ${item},`).join('\n')}\n} from '${specifier}';\n`;
  return text.slice(0, match.start) + statement + text.slice(match.end);
}

/** Removes `name` from `import { … } from '<specifier>'` (the whole statement when it was the last name). */
export function removeNamedImport(text: string, specifier: string, name: string): string {
  for (const match of namedImports(text, specifier)) {
    if (!match.names.map(localName).includes(name)) continue;
    const rest = match.names.filter((entry) => localName(entry) !== name);
    const statement =
      rest.length === 0
        ? ''
        : `import ${match.typeOnly ? 'type ' : ''}{\n${rest.map((entry) => `  ${entry},`).join('\n')}\n} from '${specifier}';\n`;
    return text.slice(0, match.start) + statement + text.slice(match.end);
  }
  return text;
}

/** The string items of `export const <name> = [ … ]` (the array literal right after the `=`). */
function stringArray(text: string, name: string, file: string): { start: number; end: number; items: string[] } {
  const match = new RegExp(`export const ${escape(name)}\\s*=\\s*\\[([^\\]]*)\\]`).exec(text);
  if (match === null) throw new GenError(`${file}: no \`export const ${name} = [ … ]\` array literal`);
  const items = [...(match[1] ?? '').matchAll(/'([^']*)'/g)].map((item) => item[1] ?? '');
  const open = match.index + match[0].indexOf('[');
  return { start: open, end: match.index + match[0].length, items };
}

function writeStringArray(text: string, at: { start: number; end: number }, items: readonly string[]): string {
  return `${text.slice(0, at.start)}[${items.map((item) => `'${item}'`).join(', ')}]${text.slice(at.end)}`;
}

export function stringArrayItems(text: string, name: string, file: string): string[] {
  return stringArray(text, name, file).items;
}

/** Adds `item` at the end of the array, or right after the item `after` when given. */
export function appendToStringArray(text: string, name: string, item: string, file: string, after?: string): string {
  const array = stringArray(text, name, file);
  if (array.items.includes(item)) throw new GenError(`${file}: ${name} already lists '${item}'`);
  if (after === undefined) return writeStringArray(text, array, [...array.items, item]);
  const at = array.items.indexOf(after);
  if (at < 0) throw new GenError(`${file}: ${name} has no '${after}' (it lists ${array.items.join(', ')})`);
  return writeStringArray(text, array, array.items.toSpliced(at + 1, 0, item));
}

export function removeFromStringArray(text: string, name: string, item: string, file: string): string {
  const array = stringArray(text, name, file);
  return writeStringArray(
    text,
    array,
    array.items.filter((candidate) => candidate !== item),
  );
}

/** Removes a one-line object entry `<key>: …,` (bare or quoted key). */
export function removeObjectEntryLine(text: string, key: string): Removal {
  const pattern = new RegExp(`^\\s*(?:${escape(key)}|'${escape(key)}'):\\s.*,\\s*$`);
  return removeLines(text, (line) => pattern.test(line));
}

/**
 * Inserts a row at the end of the first markdown table after the heading line `heading` (e.g. `## Endpoints`).
 * Prettier re-aligns the table afterwards.
 */
export function appendTableRow(markdown: string, heading: string, row: string, file: string): string {
  const lines = markdown.split('\n');
  const head = lines.indexOf(heading);
  if (head < 0) throw new GenError(`${file}: no "${heading}" heading`);
  const first = lines.findIndex((line, index) => index > head && line.startsWith('|'));
  if (first < 0) throw new GenError(`${file}: no table under "${heading}"`);
  let last = first;
  while (lines[last + 1]?.startsWith('|') === true) last += 1;
  lines.splice(last + 1, 0, row);
  return lines.join('\n');
}

/** Removes table rows whose first cell is `` `id` ``. */
export function removeTableRows(markdown: string, id: string): Removal {
  const pattern = new RegExp(`^\\|\\s*\`${escape(id)}\`\\s*\\|`);
  return removeLines(markdown, (line) => pattern.test(line));
}

/** Endpoint ids declared in a contract fragment (`name: endpoint.get(…)`). */
export function endpointIdsOf(contract: string): string[] {
  return [...contract.matchAll(/^\s*([a-zA-Z]+):\s*endpoint\s*\.\s*(?:get|post|put|patch|delete)\(/gm)].map(
    (match) => match[1] ?? '',
  );
}

/**
 * Removes the list entry that loads `specifier` on demand (`onDemand(api, async () => (await import('<specifier>'))…),`
 * in a fragment table), however Prettier wrapped it: from the line where the entry's call opens to the line where its
 * parentheses close. Count 0 when there is none; throws when the entry is not a balanced call ending in `),`.
 */
export function removeLazyEntry(text: string, specifier: string, file: string): Removal {
  const lines = text.split('\n');
  const needle = `import('${specifier}')`;
  const at = lines.findIndex((line) => line.includes(needle));
  if (at < 0) return { text, count: 0 };
  // The entry opens on the nearest line at or above the import that starts with a call.
  let from = at;
  while (from > 0 && !/^\s*[\w$]+\(/.test(lines[from] ?? '')) from -= 1;
  let depth = 0;
  let to = from;
  for (; to < lines.length; to += 1) {
    for (const char of lines[to] ?? '') {
      if (char === '(') depth += 1;
      else if (char === ')') depth -= 1;
    }
    if (depth === 0) break;
  }
  if (depth !== 0 || to < at || !/\),\s*$/.test(lines[to] ?? '')) {
    throw new GenError(`${file}: cannot find the whole entry loading '${specifier}': remove it by hand`);
  }
  lines.splice(from, to - from + 1);
  return { text: lines.join('\n'), count: 1 };
}
