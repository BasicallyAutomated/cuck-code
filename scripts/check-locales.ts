/**
 * check:locales — checks every translated catalog (config/locales.ts, src/copy/<id>/) against the English source:
 *  - no key English lacks (a retired or misspelled key), and every value where English has text is text;
 *  - every translated text has exactly English's `{parameters}` (a dropped `{count}` would show a raw brace);
 *  - a `complete` language misses no key (`partial` ones print their coverage: missing keys show in English);
 *  - every language in LOCALES has its folder and every folder is listed; a translated emoji module has English's
 *    rows (same glyphs, same order).
 * Modules in UNTRANSLATED_MODULES (dev surfaces only) are neither required nor checked.
 *
 * Usage: node scripts/check-locales.ts            (part of check:static)
 *        node scripts/check-locales.ts --missing de   every key German lacks, with the English text to translate
 *        node scripts/check-locales.ts --write-stubs  writes every missing key of every translated module into its
 *                                                     src/copy/<id>/<module>.ts as the English text, marked
 *                                                     `// TODO: translate` (the generator's marker), and prints what
 *                                                     it wrote; check mode is unchanged and still lists them
 */
import { pathToFileURL } from 'node:url';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import ts from 'typescript';
import { LOCALES, SOURCE_LOCALE, UNTRANSLATED_MODULES, type LocaleDefinition } from '../config/locales.ts';
import { en } from '../src/copy/en/index.ts';
import { emoji as enEmoji } from '../src/copy/en/emoji.ts';
import { REPO_ROOT } from './lib/paths.ts';

/** Every text of a catalog by its dot path (`chat.composer.placeholder`). Non-text leaves map to `null`. */
export function flatten(
  node: unknown,
  prefix = '',
  out = new Map<string, string | null>(),
): Map<string, string | null> {
  if (typeof node === 'string') {
    out.set(prefix, node);
    return out;
  }
  if (typeof node !== 'object' || node === null || Array.isArray(node)) {
    out.set(prefix, null);
    return out;
  }
  for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
    flatten(value, prefix === '' ? key : `${prefix}.${key}`, out);
  }
  return out;
}

/** The `{name}` placeholders of a text, sorted (a repeated one counts once). */
export const parameters = (text: string): string =>
  [...new Set([...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1] ?? ''))].sort().join(',');

export interface Comparison {
  /** Problems that always fail the check. */
  readonly errors: readonly string[];
  /** Source keys the translation lacks (fail only for a complete language). */
  readonly missing: readonly string[];
  /** Keys required of the translation (the source's, minus untranslated modules). */
  readonly required: number;
}

/** A styled text (a `{ cuck, standard }` node, A1.14) ends in its style. */
const isStyleLeaf = (key: string): boolean => key.endsWith('.cuck') || key.endsWith('.standard');

/** Compares one translated catalog with the source. */
export function compareCatalogs(
  source: unknown,
  translation: unknown,
  untranslated: readonly string[] = UNTRANSLATED_MODULES,
  /** The naming styles the language has wording for: a styled text of another style is not required of it. */
  styles: readonly string[] = ['cuck', 'standard'],
): Comparison {
  const skip = (key: string): boolean => untranslated.includes(key.split('.')[0] ?? '');
  const from = flatten(source);
  const to = flatten(translation);
  const errors: string[] = [];
  const missing: string[] = [];
  let required = 0;
  for (const [key, text] of from) {
    if (skip(key) || text === null) continue;
    if (isStyleLeaf(key) && !styles.includes(key.slice(key.lastIndexOf('.') + 1))) continue;
    required += 1;
    if (!to.has(key)) {
      missing.push(key);
      continue;
    }
    const translated = to.get(key);
    if (typeof translated !== 'string') {
      errors.push(`${key}: not a text`);
    } else if (parameters(translated) !== parameters(text)) {
      errors.push(`${key}: parameters {${parameters(translated)}} where English has {${parameters(text)}}`);
    } else if (translated.trim() === '' && text.trim() !== '') {
      errors.push(`${key}: empty`);
    }
  }
  for (const key of to.keys()) {
    if (skip(key)) errors.push(`${key}: module '${key.split('.')[0] ?? ''}' is not translated (UNTRANSLATED_MODULES)`);
    else if (!from.has(key)) errors.push(`${key}: not in the English catalog (retired or misspelled)`);
  }
  return { errors, missing, required };
}

/** A translated emoji module must list English's glyphs in English's order. */
export function compareEmoji(
  source: Readonly<Record<string, readonly (readonly string[])[]>>,
  translation: unknown,
): string[] {
  const problems: string[] = [];
  const rows = translation as Readonly<Record<string, readonly (readonly string[])[] | undefined>>;
  for (const [category, entries] of Object.entries(source)) {
    const translated = rows[category];
    const glyphs = (list: readonly (readonly string[])[] | undefined) => (list ?? []).map((row) => row[0]).join(' ');
    if (glyphs(translated) !== glyphs(entries)) problems.push(`emoji.${category}: not English's emoji in its order`);
    for (const row of translated ?? []) {
      if (row.length !== 3 || row.some((cell) => typeof cell !== 'string' || cell.trim() === '')) {
        problems.push(`emoji.${category}: '${String(row[0])}' needs a name and keywords`);
      }
    }
  }
  return problems;
}

/** The marker a stubbed key carries until a person translates it (the generator's TODO convention). */
export const STUB_MARK = '// TODO: translate';

/** One key to stub: its path below the module (`['composer', 'placeholder']`) and the English text. */
export interface StubEntry {
  readonly path: readonly string[];
  readonly text: string;
}

export interface StubReport {
  /** The module's source with the stubs written in. */
  readonly source: string;
  /** Keys written, as dot paths from the catalog root. */
  readonly stubbed: readonly string[];
  /** Keys not written, with why (a text where English has keys, a one-line object, no such module). */
  readonly skipped: readonly { readonly key: string; readonly reason: string }[];
}

const literal = (text: string): string =>
  `'${text.replaceAll('\\', '\\\\').replaceAll("'", "\\'").replaceAll('\n', '\\n').replaceAll('\r', '\\r')}'`;
const keyText = (name: string): string => (/^[A-Za-z_$][\w$]*$/.test(name) ? name : literal(name));

const unwrap = (expression: ts.Expression): ts.Expression => {
  let current = expression;
  while (ts.isAsExpression(current) || ts.isSatisfiesExpression(current) || ts.isParenthesizedExpression(current)) {
    current = current.expression;
  }
  return current;
};

const nameOf = (name: ts.PropertyName): string | undefined =>
  ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name) ? name.text : undefined;

/** The object literal of `export const <name> = { … }` (through `as const` / `satisfies`), if the file has one. */
function moduleObject(file: ts.SourceFile, name: string): ts.ObjectLiteralExpression | undefined {
  for (const statement of file.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    for (const declaration of statement.declarationList.declarations) {
      if (
        ts.isIdentifier(declaration.name) &&
        declaration.name.text === name &&
        declaration.initializer !== undefined
      ) {
        const value = unwrap(declaration.initializer);
        return ts.isObjectLiteralExpression(value) ? value : undefined;
      }
    }
  }
  return undefined;
}

/** The lines of a key chain (`a: { b: 'text', // TODO… }`), indented from `indent`. */
function renderChain(keys: readonly string[], text: string, indent: string): string[] {
  const [head = '', ...rest] = keys;
  if (rest.length === 0) return [`${indent}${keyText(head)}: ${literal(text)}, ${STUB_MARK}`];
  return [`${indent}${keyText(head)}: {`, ...renderChain(rest, text, `${indent}  `), `${indent}},`];
}

/** Appends lines as the last members of `object` (a multi-line literal): a comma after its last member if it has none. */
function appendMembers(
  source: string,
  file: ts.SourceFile,
  object: ts.ObjectLiteralExpression,
  lines: (indent: string) => string[],
): string | { readonly reason: string } {
  const closeAt = object.getEnd() - 1;
  const lineStart = source.lastIndexOf('\n', closeAt - 1) + 1;
  const closeIndent = source.slice(lineStart, closeAt);
  if (!/^\s*$/.test(closeIndent)) return { reason: 'its object is on one line (stub it by hand)' };
  const first = object.properties[0];
  const firstStart = first?.getStart(file) ?? closeAt;
  const firstLine = source.slice(source.lastIndexOf('\n', firstStart - 1) + 1, firstStart);
  const indent = first !== undefined && /^\s*$/.test(firstLine) ? firstLine : `${closeIndent}  `;
  const block = lines(indent)
    .map((line) => `${line}\n`)
    .join('');
  let out = source.slice(0, lineStart) + block + source.slice(lineStart);
  const last = object.properties[object.properties.length - 1];
  if (last !== undefined && !object.properties.hasTrailingComma) {
    const commaAt = last.getEnd();
    out = `${out.slice(0, commaAt)},${out.slice(commaAt)}`;
  }
  return out;
}

/** Writes one key into a module's source, or says why not. */
function stubOne(
  source: string,
  moduleName: string,
  path: readonly string[],
  english: string,
): string | { readonly reason: string } {
  const file = ts.createSourceFile('module.ts', source, ts.ScriptTarget.Latest, true);
  let object = moduleObject(file, moduleName);
  if (object === undefined) return { reason: `no \`export const ${moduleName}\` object literal` };
  for (let depth = 0; depth < path.length; depth += 1) {
    const name = path[depth] ?? '';
    const found = object.properties.find(
      (member): member is ts.PropertyAssignment => ts.isPropertyAssignment(member) && nameOf(member.name) === name,
    );
    if (found === undefined) {
      const rest = path.slice(depth);
      return appendMembers(source, file, object, (indent) => renderChain(rest, english, indent));
    }
    if (depth === path.length - 1) return { reason: 'already present' };
    const value = unwrap(found.initializer);
    if (!ts.isObjectLiteralExpression(value)) {
      return { reason: `${path.slice(0, depth + 1).join('.')} is a text in this language where English has keys` };
    }
    object = value;
  }
  return { reason: 'no key path' };
}

/**
 * Writes each entry into a module's source (`export const <moduleName> = { … }`) as the English text, marked
 * `// TODO: translate`, at the end of the object it belongs to (a missing object is created). Keys already present
 * are never touched; the rest of the file keeps its text and comments.
 */
export function stubModule(source: string, moduleName: string, entries: readonly StubEntry[]): StubReport {
  let text = source;
  const stubbed: string[] = [];
  const skipped: { key: string; reason: string }[] = [];
  for (const entry of entries) {
    const key = [moduleName, ...entry.path].join('.');
    const result = stubOne(text, moduleName, entry.path, entry.text);
    if (typeof result === 'string') {
      text = result;
      stubbed.push(key);
    } else {
      skipped.push({ key, reason: result.reason });
    }
  }
  return { source: text, stubbed, skipped };
}

interface Report {
  readonly ok: boolean;
  readonly lines: readonly string[];
}

async function checkLocale(locale: LocaleDefinition, missingFor: string | undefined): Promise<Report> {
  const dir = path.join(REPO_ROOT, 'src/copy', locale.id);
  if (!existsSync(path.join(dir, 'index.ts'))) {
    return {
      ok: false,
      lines: [`${locale.id}: src/copy/${locale.id}/index.ts is missing (config/locales.ts lists it)`],
    };
  }
  const module = (await import(path.join(dir, 'index.ts'))) as Readonly<Record<string, unknown>>;
  const catalog = module[locale.id];
  if (catalog === undefined) {
    return { ok: false, lines: [`${locale.id}: src/copy/${locale.id}/index.ts must export \`${locale.id}\``] };
  }
  const { errors, missing, required } = compareCatalogs(en, catalog, UNTRANSLATED_MODULES, locale.styles);
  const problems = [...errors];
  if (existsSync(path.join(dir, 'emoji.ts'))) {
    const { emoji } = (await import(path.join(dir, 'emoji.ts'))) as { readonly emoji: unknown };
    problems.push(...compareEmoji(enEmoji, emoji));
  }
  const lines = problems.map((problem) => `${locale.id}: ${problem}`);
  const coverage = `${String(required - missing.length)} of ${String(required)} keys`;
  if (missingFor === locale.id) {
    const english = flatten(en);
    for (const key of missing) lines.push(`${key}: ${JSON.stringify(english.get(key))}`);
  }
  if (locale.status === 'complete' && missing.length > 0) {
    lines.push(
      `${locale.id}: ${String(missing.length)} key(s) not translated (a complete language): ${missing.slice(0, 8).join(', ')}` +
        `${missing.length > 8 ? ', …' : ''}\n  list them: node scripts/check-locales.ts --missing ${locale.id}` +
        ` (or mark the language 'partial' in config/locales.ts while it catches up)`,
    );
    return { ok: false, lines };
  }
  if (missingFor !== locale.id) lines.push(`${locale.id} (${locale.status}): ${coverage}`);
  return { ok: problems.length === 0, lines };
}

/**
 * `--write-stubs`: every key a translated module lacks is written into that module as English, marked (STUB_MARK).
 * A language's module with no file at all is not created here (its key list prints, to create it as the generator
 * does for a new feature).
 */
async function writeStubs(): Promise<void> {
  const lines: string[] = [];
  let written = 0;
  for (const locale of LOCALES as readonly LocaleDefinition[]) {
    if (locale.id === SOURCE_LOCALE) continue;
    const dir = path.join(REPO_ROOT, 'src/copy', locale.id);
    if (!existsSync(path.join(dir, 'index.ts'))) {
      lines.push(`${locale.id}: src/copy/${locale.id}/index.ts is missing: nothing stubbed`);
      continue;
    }
    const module = (await import(path.join(dir, 'index.ts'))) as Readonly<Record<string, unknown>>;
    const catalog = module[locale.id];
    if (catalog === undefined) {
      lines.push(`${locale.id}: src/copy/${locale.id}/index.ts must export \`${locale.id}\`: nothing stubbed`);
      continue;
    }
    const { missing } = compareCatalogs(en, catalog, UNTRANSLATED_MODULES, locale.styles);
    const english = flatten(en);
    const byModule = new Map<string, StubEntry[]>();
    for (const key of missing) {
      const [moduleName = '', ...rest] = key.split('.');
      const entries = byModule.get(moduleName) ?? [];
      entries.push({ path: rest, text: english.get(key) ?? '' });
      byModule.set(moduleName, entries);
    }
    for (const [moduleName, entries] of byModule) {
      const file = path.join(dir, `${moduleName}.ts`);
      const shown = `src/copy/${locale.id}/${moduleName}.ts`;
      if (!existsSync(file)) {
        lines.push(`${locale.id}: ${shown} does not exist: ${String(entries.length)} key(s) not stubbed`);
        continue;
      }
      const source = readFileSync(file, 'utf8');
      const report = stubModule(source, moduleName, entries);
      if (report.source !== source) writeFileSync(file, report.source);
      written += report.stubbed.length;
      if (report.stubbed.length > 0) {
        lines.push(
          `${locale.id}: wrote ${String(report.stubbed.length)} stub(s) in ${shown}: ${report.stubbed.join(', ')}`,
        );
      }
      for (const skip of report.skipped) lines.push(`${locale.id}: not stubbed ${skip.key}: ${skip.reason}`);
    }
    if (byModule.size === 0) lines.push(`${locale.id}: nothing to stub`);
  }
  process.stdout.write(`check:locales --write-stubs: ${String(written)} stub(s) written\n${lines.join('\n')}\n`);
}

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { missing: { type: 'string' }, 'write-stubs': { type: 'boolean' } } });
  if (values['write-stubs'] === true) {
    await writeStubs();
    return;
  }
  const reports: Report[] = [];
  for (const locale of LOCALES as readonly LocaleDefinition[]) {
    if (locale.id === SOURCE_LOCALE) continue;
    reports.push(await checkLocale(locale, values.missing));
  }
  const listed = new Set<string>(LOCALES.map((locale) => locale.id));
  const folders = readdirSync(path.join(REPO_ROOT, 'src/copy'), { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !listed.has(entry.name))
    .map((entry) => entry.name);
  for (const folder of folders) {
    reports.push({
      ok: false,
      lines: [`src/copy/${folder}/: not a language in config/locales.ts (list it or delete it)`],
    });
  }
  const failed = reports.some((report) => !report.ok);
  const text = `${reports.flatMap((report) => report.lines).join('\n')}\n`;
  if (failed) {
    process.stderr.write(`check:locales: failed\n${text}`);
    process.exit(1);
  }
  process.stdout.write(`check:locales: ok\n${text}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();
