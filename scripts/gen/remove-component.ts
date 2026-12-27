/**
 * component:remove — the reverse of new:component: deletes the component's folder (packages/ui/src/[<dir>/]<Name>/, found
 * through its export in packages/ui/src/index.ts), its props (and their JSDoc) in packages/ui/src/types.ts, its export, every
 * gallery specimen that renders it (in any section) with the section's import of it, and the specimen copy no
 * other code uses any more. A section new:component created goes too once its last specimen has (file, page
 * registration, e2e SECTIONS entry, copy block, baselines), and the rows of docs/design-bible/08-components.md whose
 * Use cell starts with the component. Refuses (and changes nothing) when other code still uses the component.
 *
 * Usage: pnpm component:remove <Name>
 */
import path from 'node:path';
import { parseArgs } from 'node:util';
import { componentFiles, UI } from './new-component.ts';
import {
  baselineCommand,
  GALLERY,
  gallerySections,
  planEmptySectionRemoval,
  removeCopyBlock,
  type Section,
} from './lib/gallery.ts';
import { runMain } from './lib/io.ts';
import { componentNames, GenError, type ComponentNames } from './lib/names.ts';
import { listFiles, Plan } from './lib/plan.ts';
import { danglingImports, references } from './lib/refs.ts';
import { removeLines, removeNamedImport } from './lib/text.ts';

export const USAGE = 'Usage: pnpm component:remove <Name>';

/** Removes lines [from, to] (inclusive) plus one following blank line. */
function cut(lines: string[], from: number, to: number): string[] {
  const end = lines[to + 1] === '' ? to + 1 : to;
  return [...lines.slice(0, from), ...lines.slice(end + 1)];
}

/** Removes `export interface <Name>Props {…}` and the JSDoc right above it. */
function removeProps(text: string, name: string): string {
  const lines = text.split('\n');
  const start = lines.findIndex((line) => line.startsWith(`export interface ${name}Props `));
  if (start < 0) return text;
  const end = lines.findIndex((line, index) => index > start && line === '}');
  let from = start;
  if (lines[start - 1]?.trim() === '*/') {
    while (from > 0 && !(lines[from - 1] ?? '').trim().startsWith('/**')) from -= 1;
    from -= 1;
  }
  return cut(lines, from, end).join('\n');
}

/**
 * Removes every `<Specimen …>` … `</Specimen>` block that renders `<Name`; returns the text and the copy keys
 * (`gallery.…`) those blocks used.
 */
function removeSpecimens(
  text: string,
  name: string,
): { readonly text: string; readonly keys: string[]; readonly sections: string[] } {
  const lines = text.split('\n');
  const keys: string[] = [];
  const sections: string[] = [];
  const uses = new RegExp(`<${name}\\b`);
  for (let start = lines.length - 1; start >= 0; start -= 1) {
    const open = lines[start] ?? '';
    if (!/^\s*<Specimen\b/.test(open)) continue;
    const indent = /^\s*/.exec(open)?.[0] ?? '';
    const end = lines.findIndex((line, index) => index >= start && line === `${indent}</Specimen>`);
    if (end < 0) continue;
    const block = lines.slice(start, end + 1);
    if (!block.some((line) => uses.test(line))) continue;
    for (const line of block) keys.push(...[...line.matchAll(/t\('(gallery\.[\w$.]+)'\)/g)].map((m) => m[1] ?? ''));
    const owner = lines.slice(0, start).findLast((line) => /<GallerySection\s+name="/.test(line));
    const section = /name="([^"]+)"/.exec(owner ?? '')?.[1];
    if (section !== undefined) sections.push(section);
    lines.splice(start, end - start + 1);
  }
  return { text: lines.join('\n'), keys, sections };
}

/** Where the component lives: from its export in packages/ui/src/index.ts, else the one packages/ui/src folder named after it. */
function locate(plan: Plan, names: ComponentNames): ReturnType<typeof componentFiles> {
  const exported = new RegExp(
    `^export \\{ ${names.name} \\} from '\\./(?:(.+)/)?${names.name}/${names.name}\\.tsx';`,
    'm',
  );
  const match = exported.exec(plan.read(UI.index));
  if (match) return componentFiles(names, match[1] ?? '');
  const found = listFiles(plan.root, UI.root, (rel) => rel.endsWith(`/${names.name}/${names.name}.tsx`));
  if (found.length > 1) throw new GenError(`more than one ${names.name}: ${found.join(', ')}`);
  const [tsx] = found;
  if (tsx === undefined)
    throw new GenError(`no component ${names.name} (no ${UI.root}/**/${names.name}/${names.name}.tsx)`);
  const dir = path.posix.dirname(path.posix.dirname(tsx)).slice(UI.root.length + 1);
  return componentFiles(names, dir);
}

export function planComponentRemoval(plan: Plan, nameArg: string): { readonly sections: string[] } {
  const names = componentNames(nameArg);
  const files = locate(plan, names);
  if (!plan.exists(files.dir)) throw new GenError(`no component ${names.name} (${files.dir}/ does not exist)`);
  plan.remove(files.dir);
  plan.edit(UI.types, (text) => removeProps(text, names.name));
  plan.edit(UI.index, (text) => removeLines(text, (line) => line.includes(`from '${files.exportPath}'`)).text);
  // Its rows in the components chapter: the Use (second) cell starts with `Name`.
  const row = new RegExp(`^\\|[^|]*\\|\\s*\`${names.name}\`(?![\\w(])`);
  if (plan.exists(UI.doc)) {
    plan.edit(UI.doc, (text) => removeLines(text, (line) => row.test(line)).text);
    if (new RegExp(`\`<?${names.name}\\b`).test(plan.read(UI.doc))) {
      plan.note(`${UI.doc} still names ${names.name} (pnpm check:docs will list where): rewrite those lines.`);
    }
  }

  // Specimens, in any section of the gallery.
  const keys = new Set<string>();
  const touched: Section[] = [];
  const sections = gallerySections(plan);
  for (const file of new Set(sections.map((section) => section.file))) {
    plan.edit(file, (text) => {
      const removed = removeSpecimens(text, names.name);
      if (removed.text === text) return text;
      for (const key of removed.keys) keys.add(key);
      touched.push(...sections.filter((section) => section.file === file && removed.sections.includes(section.name)));
      return new RegExp(`\\b${names.name}\\b`).test(removed.text.replace(/^import [^;]*;$/gm, ''))
        ? removed.text
        : removeNamedImport(removed.text, GALLERY.uiModule, names.name);
    });
  }
  const emptied = touched.filter((section) => planEmptySectionRemoval(plan, section)).map((section) => section.name);

  // The specimens' copy blocks that nothing else uses now (a shared block such as `chatKit.captions` stays).
  const blocks = new Set([...keys].map((key) => key.split('.').slice(1, -1).join('.')).filter(Boolean));
  for (const block of blocks) {
    const escaped = block.replaceAll('.', '\\.');
    // Quoted keys (`t('gallery.x.y')`) and object access (`gallery.x`, the e2e specs' `copy.x`) both count.
    if (references(plan, [new RegExp(`(?:'gallery|\\bgallery|\\bcopy)\\.${escaped}\\b`)]).length === 0) {
      plan.edit(GALLERY.copy, (text) => removeCopyBlock(text, block.split('.')));
    }
  }

  const problems = [...danglingImports(plan), ...references(plan, [new RegExp(`\\b${names.name}(?:Props)?\\b`)])];
  if (problems.length > 0) {
    throw new GenError(
      `${names.name} is still used; nothing was changed. Remove these uses first:\n  ${problems.join('\n  ')}`,
    );
  }
  const kept = [...new Set(touched.map((section) => section.name))].filter((name) => !emptied.includes(name));
  for (const section of kept) {
    plan.note(
      `The '${section}' gallery section lost a specimen: regenerate its baselines with:\n  ${baselineCommand(section)}`,
    );
  }
  for (const section of emptied) plan.note(`The '${section}' gallery section was empty: removed with its baselines.`);
  return { sections: kept };
}

async function main(argv: readonly string[]): Promise<void> {
  const { values, positionals } = parseArgs({
    args: [...argv],
    allowPositionals: true,
    options: { help: { type: 'boolean', default: false } },
  });
  const [name, ...extra] = positionals;
  if (values.help || name === undefined || extra.length > 0) {
    process.stdout.write(`${USAGE}\n`);
    process.exitCode = values.help ? 0 : 1;
    return;
  }
  const plan = new Plan();
  planComponentRemoval(plan, name);
  await plan.commit();
}

if (import.meta.main) runMain('component:remove', main);
