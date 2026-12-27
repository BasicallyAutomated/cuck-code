/**
 * new:component — adds a UI-library component with everything the library requires (docs/design-bible/08-components.md):
 *  - packages/ui/src/[<dir>/]<Name>/<Name>.tsx and <Name>.module.css (tokens only, `@layer components`; none with --no-css);
 *  - its props in packages/ui/src/types.ts, in the category's region (no className/style/render; JSDoc with "Use when" and
 *    "Don't use when"), and its export in packages/ui/src/index.ts;
 *  - a TODO row in the category's "Need X → use Y" table of docs/design-bible/08-components.md (check:docs fails
 *    while an export has no row);
 *  - a gallery specimen in a section (the category's, or --section: an existing one or a new one with its file,
 *    page registration, e2e SECTIONS entry and title), its copy inside that section's copy block (a name that is
 *    taken gets a `Specimen` suffix instead of failing), and a unit test (<Name>.test.tsx).
 * The section's visual baselines change with the new specimen: the run ends with the command that updates them.
 *
 * Usage: see USAGE (pnpm new:component --help).
 */
import { parseArgs } from 'node:util';
import {
  baselineCommand,
  copyKeys,
  freeKey,
  GALLERY,
  gallerySections,
  planSection,
  sectionCopyBlock,
} from './lib/gallery.ts';
import { runMain } from './lib/io.ts';
import { componentNames, GenError, objectKey, type ComponentNames } from './lib/names.ts';
import { Plan } from './lib/plan.ts';
import { appendTableRow, ensureImport, hasAnchor, insertAtAnchor } from './lib/text.ts';

export const USAGE = [
  'Usage: pnpm new:component <Name> --category <category> [--section <name>] [--dir <Sub>] [--no-css]',
  '  --category  where the props go in packages/ui/src/types.ts: actions|forms|overlays|feedback|layout|data|chat',
  '              (optional with --section <existing section>, which implies it; see SECTION_CATEGORY)',
  '  --section   the gallery section for the specimen: an existing one (data-gallery-section name) or a new',
  "              kebab-case one (created). Default: the category's section",
  '  --dir       a sub-folder of packages/ui/src for the component (Chat → packages/ui/src/Chat/<Name>/)',
  '  --no-css    no CSS module (a component that only composes other library components)',
].join('\n');

/**
 * Each category: its props anchor in packages/ui/src/types.ts is `props:<category>`; `section` is its default gallery section;
 * `table` the heading of its "Need X → use Y" table in docs/design-bible/08-components.md.
 */
export const CATEGORIES = {
  actions: { section: 'actions', table: '### Actions' },
  forms: { section: 'forms', table: '### Forms' },
  overlays: { section: 'overlays', table: '### Overlays' },
  feedback: { section: 'feedback', table: '### Async and feedback' },
  layout: { section: 'layout', table: '### Layout' },
  data: { section: 'lists', table: '### Data' },
  chat: { section: 'chat-kit', table: '### Chat kit — conversation parts' },
} as const;
export type Category = keyof typeof CATEGORIES;

/**
 * Existing sections that imply a category (--section without --category). Others need --category. A section a doc
 * pairs with a category (`--category data --section apps`) must imply that one (new-component.test.ts checks it).
 */
export const SECTION_CATEGORY: Readonly<Record<string, Category>> = {
  ...Object.fromEntries(Object.entries(CATEGORIES).map(([category, { section }]) => [section, category as Category])),
  composer: 'actions',
  inputs: 'forms',
  'overlays-navigation': 'overlays',
  code: 'data',
  settings: 'layout',
  'assistant-parts': 'chat',
  'coding-parts': 'data',
  apps: 'data',
};

export const UI = {
  root: 'packages/ui/src',
  types: 'packages/ui/src/types.ts',
  index: 'packages/ui/src/index.ts',
  /** The components chapter: one table row per export (scripts/check-docs.ts checks it). */
  doc: 'docs/design-bible/08-components.md',
} as const;

/** The TODO row new:component adds to the category's table (component:remove drops rows by their Use cell). */
export const docRow = (name: string): string =>
  `| TODO: the need ${name} meets | \`${name}\` | TODO: its key props, and what to use instead |`;

const SUB_DIR = /^[A-Za-z][A-Za-z0-9-]*(?:\/[A-Za-z][A-Za-z0-9-]*)*$/;

/** The component's files; `dir` is the sub-folder of packages/ui/src ('' for the top level, `Chat`, …). */
export const componentFiles = ({ name }: ComponentNames, dir = '') => {
  const base = `${UI.root}/${dir === '' ? '' : `${dir}/`}${name}`;
  return {
    dir: base,
    tsx: `${base}/${name}.tsx`,
    css: `${base}/${name}.module.css`,
    test: `${base}/${name}.test.tsx`,
    /** The export specifier in packages/ui/src/index.ts. */
    exportPath: `./${base.slice(UI.root.length + 1)}/${name}.tsx`,
    /** From the component's folder up to packages/ui/src. */
    up: '../'.repeat(dir === '' ? 1 : dir.split('/').length + 1),
  };
};

function component({ name, kebab }: ComponentNames, up: string, withCss: boolean): string {
  return `/** ${name} — TODO: one line on what it shows (the props' JSDoc in ${up}types.ts says when to use it). */
import type { ${name}Props } from '${up}types.ts';
${withCss ? `import styles from './${name}.module.css';\n` : ''}
export function ${name}({ label }: ${name}Props) {
  return (
    <div ${withCss ? `className={styles['${kebab}']} ` : ''}data-ui="${kebab}">
      {label}
    </div>
  );
}
`;
}

function css({ name, kebab }: ComponentNames): string {
  return `/* ${name}: the kit's --cc-* tokens only (Stylelint refuses raw values and unprefixed tokens), logical properties, the library's layer. */
@layer components {
  .${kebab} {
    display: inline-flex;
    align-items: center;
    padding-block: var(--cc-space-1);
    padding-inline: var(--cc-space-2);
    border: thin solid var(--cc-color-border);
    border-radius: var(--cc-radius-control);
    color: var(--cc-color-fg);
    font-size: var(--cc-font-size-sm);
  }
}
`;
}

function props({ name }: ComponentNames): string {
  return `/**
 * ${name} — TODO: what it is.
 *
 * Use when: TODO (the situation it is made for).
 * Don't use when: TODO (and which component to use instead).
 */
export interface ${name}Props {
  /** Visible text, from the copy catalog. */
  readonly label: CopyText;
}
`;
}

function unitTest({ name }: ComponentNames, up: string, copyPath: string): string {
  return `import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '${up}../../../src/copy/index.ts';
import { ${name} } from './${name}.tsx';

afterEach(cleanup);

describe('${name}', () => {
  it('renders its label', () => {
    render(<${name} label={t('${copyPath}.label')} />);
    expect(screen.getByText(t('${copyPath}.label'))).toBeInTheDocument();
  });
});
`;
}

export interface NewComponentArgs {
  readonly name: string;
  readonly category?: string | undefined;
  readonly section?: string | undefined;
  readonly dir?: string | undefined;
  readonly css?: boolean | undefined;
}

export interface PlannedComponent {
  readonly names: ComponentNames;
  readonly section: string;
  readonly sectionCreated: boolean;
  /** `gallery.<block>.<key>`: the specimen's copy (caption, label). */
  readonly copyPath: string;
}

function resolveCategory(category: string | undefined, section: string | undefined): Category {
  const known = Object.keys(CATEGORIES).join(', ');
  if (category !== undefined) {
    if (!(category in CATEGORIES)) throw new GenError(`--category must be one of ${known}, got '${category}'`);
    return category as Category;
  }
  const implied = section === undefined ? undefined : SECTION_CATEGORY[section];
  if (implied !== undefined) return implied;
  throw new GenError(
    `--category is required: it picks the props region in ${UI.types} (${known}). ` +
      (section === undefined
        ? `Or pass --section <name> of a section that implies it (${Object.keys(SECTION_CATEGORY).join(', ')}).`
        : `Section '${section}' does not imply one.`),
  );
}

export function planComponent(plan: Plan, args: NewComponentArgs): PlannedComponent {
  const names = componentNames(args.name);
  const category = resolveCategory(args.category, args.section);
  const dir = (args.dir ?? '').replace(/^src\/ui\/?/, '').replace(/\/+$/, '');
  if (dir !== '' && !SUB_DIR.test(dir))
    throw new GenError(`--dir must be a sub-folder of packages/ui/src (like Chat), got '${dir}'`);
  const files = componentFiles(names, dir);
  const withCss = args.css ?? true;
  if (plan.exists(files.dir)) throw new GenError(`${files.dir} already exists`);
  if (new RegExp(`\\b${names.name}Props\\b`).test(plan.read(UI.types))) {
    throw new GenError(`${UI.types} already declares ${names.name}Props`);
  }
  if (new RegExp(`^export \\{[^}]*\\b${names.name}\\b`, 'm').test(plan.read(UI.index))) {
    throw new GenError(`${UI.index} already exports a ${names.name}`);
  }
  const table = CATEGORIES[category].table;
  if (!plan.read(UI.doc).split('\n').includes(table)) {
    throw new GenError(
      `${UI.doc}: no "${table}" heading for the ${category} table (restore it, or add the row by hand)`,
    );
  }
  if (!hasAnchor(plan.read(UI.types), `props:${category}`)) {
    throw new GenError(`${UI.types}: the \`// @gen:props:${category}\` anchor is missing`);
  }

  // The gallery section: existing (by its data-gallery-section name) or new.
  const sectionName = args.section ?? CATEGORIES[category].section;
  const existing = gallerySections(plan).find((section) => section.name === sectionName);
  const created = existing === undefined ? planSection(plan, sectionName) : undefined;
  const sectionFile = existing?.file ?? created?.file ?? '';
  if (!hasAnchor(plan.read(sectionFile), `specimens:${sectionName}`)) {
    throw new GenError(`${sectionFile}: the \`{/* @gen:specimens:${sectionName} */}\` anchor is missing`);
  }

  // The specimen's copy: inside the section's copy block when it has one, else a block of its own at the top level.
  const block = sectionCopyBlock(plan.read(GALLERY.copy), sectionName);
  const key = freeKey(copyKeys(plan.read(GALLERY.copy), block === undefined ? [] : [block]), names.camel, 'Specimen');
  const copyPath = ['gallery', ...(block === undefined ? [] : [block]), key].join('.');
  const entry = `${objectKey(key)}: {\n  caption: '${names.name}',\n  label: 'Sample ${names.kebab.replaceAll('-', ' ')}',\n},`;
  plan.edit(GALLERY.copy, (text) =>
    insertAtAnchor(text, block === undefined ? 'gallery-copy' : `gallery-copy:${sectionName}`, entry, GALLERY.copy),
  );

  plan.create(files.tsx, component(names, files.up, withCss));
  if (withCss) plan.create(files.css, css(names));
  plan.create(files.test, unitTest(names, files.up, copyPath));
  plan.edit(UI.types, (text) => insertAtAnchor(text, `props:${category}`, props(names), UI.types));
  plan.edit(UI.index, (text) =>
    insertAtAnchor(text, 'ui-exports', `export { ${names.name} } from '${files.exportPath}';`, UI.index),
  );
  plan.edit(UI.doc, (text) => appendTableRow(text, table, docRow(names.name), UI.doc));
  plan.edit(sectionFile, (text) =>
    insertAtAnchor(
      ensureImport(text, GALLERY.uiModule, names.name),
      `specimens:${sectionName}`,
      [
        `<Specimen caption={t('${copyPath}.caption')}>`,
        `  <${names.name} label={t('${copyPath}.label')} />`,
        '</Specimen>',
      ].join('\n'),
      sectionFile,
    ),
  );
  return { names, section: sectionName, sectionCreated: created !== undefined, copyPath };
}

async function main(argv: readonly string[]): Promise<void> {
  const { values, positionals } = parseArgs({
    args: [...argv],
    allowPositionals: true,
    options: {
      category: { type: 'string' },
      section: { type: 'string' },
      dir: { type: 'string' },
      'no-css': { type: 'boolean', default: false },
      help: { type: 'boolean', default: false },
    },
  });
  const [name, ...extra] = positionals;
  if (values.help || name === undefined || extra.length > 0) {
    process.stdout.write(`${USAGE}\n`);
    process.exitCode = values.help ? 0 : 1;
    return;
  }
  const plan = new Plan();
  const planned = planComponent(plan, {
    name,
    category: values.category,
    section: values.section,
    dir: values.dir,
    css: !values['no-css'],
  });
  plan.note(
    [
      `Next: write ${name}'s JSDoc (Use when / Don't use when) and its real props, replace the TODOs of its row in`,
      `${UI.doc}, then check it in the gallery`,
      `(pnpm dev, /__gallery?section=${planned.section}). Its copy is \`${planned.copyPath}.*\`.`,
      `If it imports @base-ui/react/<part>, list that part in tests/setup/browser-deps.ts (pnpm test checks it).`,
      `The specimen changes the '${planned.section}' section's visual baselines; regenerate them on the host with:`,
      `  ${baselineCommand(planned.section)}`,
      `Then: pnpm verify. Remove it again with: pnpm component:remove ${name}` +
        (planned.sectionCreated ? ' (which also removes the section once it is empty)' : ''),
    ].join('\n'),
  );
  await plan.commit();
}

if (import.meta.main) runMain('new:component', main);
