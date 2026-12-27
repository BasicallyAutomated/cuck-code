/**
 * The dev gallery as the component generators see it: its sections (each a `<GallerySection name="…">` in
 * src/features/dev-gallery/sections/*.tsx, with a `{/* @gen:specimens:<name> *\/}` anchor), the page that renders
 * them, the e2e spec's SECTIONS list, and the gallery copy module (src/copy/en/gallery.ts), whose section blocks
 * carry `// @gen:gallery-copy:<name>` anchors. Copy is addressed by key path under `gallery` (['chatKit', 'x']).
 */
import { GenError, objectKey, pascalCase, sentenceCase, camelCase, KEBAB_CASE } from './names.ts';
import type { Plan } from './plan.ts';
import { insertAtAnchor, removeImportsFrom, removeLines } from './text.ts';

export const GALLERY = {
  sections: 'src/features/dev-gallery/sections',
  page: 'src/features/dev-gallery/GalleryPage.tsx',
  spec: 'tests/e2e/gallery/gallery.spec.ts',
  snapshots: 'tests/e2e/gallery/gallery.spec.ts-snapshots',
  copy: 'src/copy/en/gallery.ts',
  /** A section file's import of the UI library. */
  uiModule: '@cuckcode/ui',
} as const;

/** The header line that marks a section new:component created (component:remove deletes it with its last specimen). */
export const GENERATED_SECTION_MARK = 'made by pnpm new:component --section';

export interface Section {
  readonly name: string;
  readonly file: string;
}

/** Every gallery section (name and file), in file order. */
export function gallerySections(plan: Plan): Section[] {
  return plan
    .files([GALLERY.sections], (rel) => rel.endsWith('.tsx'))
    .flatMap((file) =>
      [...plan.read(file).matchAll(/<GallerySection\s+name="([^"]+)"/g)].map((match) => ({
        name: match[1] ?? '',
        file,
      })),
    );
}

/** The command that regenerates one section's visual baselines (both themes) on the host. */
export function baselineCommand(section: string): string {
  return (
    'pnpm check:bundles && PW_PREBUILT=1 pnpm exec playwright test tests/e2e/gallery --project=chromium ' +
    `--update-snapshots -g "${screenshotTitle(section)}"`
  );
}

/** The title gallery.spec.ts gives a section's screenshot test (`-g` matches it, and only it, in both themes). */
export function screenshotTitle(section: string): string {
  return `screenshot: ${section} section`;
}

/* ───────────── the copy module ───────────── */

const indentOf = (line: string): number => /^ */.exec(line)?.[0].length ?? 0;
const KEY_LINE = /^ *(?:'([^']+)'|([\w$]+)):/;

/** [start, end] line indexes of the object block at `path` (`  key: {` … `  },`), or undefined. */
function blockRange(lines: readonly string[], path: readonly string[]): readonly [number, number] | undefined {
  let from = lines.findIndex((line) => line.startsWith('export const gallery = {'));
  let to = lines.findIndex((line, index) => index > from && line === '} as const;');
  if (from < 0 || to < 0) return undefined;
  for (const [depth, key] of path.entries()) {
    const indent = ' '.repeat(2 * (depth + 1));
    const start = lines.findIndex(
      (line, index) =>
        index > from && index < to && (line === `${indent}${objectKey(key)}: {` || line === `${indent}'${key}': {`),
    );
    if (start < 0) return undefined;
    const end = lines.findIndex((line, index) => index > start && line === `${indent}},`);
    if (end < 0 || end > to) return undefined;
    [from, to] = [start, end];
  }
  return [from, to];
}

/** The keys directly inside the block at `path` ([] = the top level). */
export function copyKeys(text: string, path: readonly string[]): Set<string> {
  const lines = text.split('\n');
  const range = blockRange(lines, path);
  if (range === undefined) return new Set();
  const indent = 2 * (path.length + 1);
  const keys = new Set<string>();
  for (let index = range[0] + 1; index < range[1]; index += 1) {
    const line = lines[index] ?? '';
    if (indentOf(line) !== indent) continue;
    const match = KEY_LINE.exec(line);
    if (match) keys.add(match[1] ?? match[2] ?? '');
  }
  return keys;
}

/** `base`, else `base<Suffix>`, `base<Suffix>2`, …: the first one not in `taken` (a collision namespaces, never refuses). */
export function freeKey(taken: ReadonlySet<string>, base: string, suffix: string): string {
  if (!taken.has(base)) return base;
  for (let n = 1; ; n += 1) {
    const candidate = `${base}${suffix}${n === 1 ? '' : String(n)}`;
    if (!taken.has(candidate)) return candidate;
  }
}

/** The top-level block holding the `@gen:gallery-copy:<section>` anchor, or undefined when it has none. */
export function sectionCopyBlock(text: string, section: string): string | undefined {
  const lines = text.split('\n');
  const at = lines.findIndex((line) => new RegExp(`@gen:gallery-copy:${section}(?![\\w:-])`).test(line));
  if (at < 0) return undefined;
  for (let index = at - 1; index >= 0; index -= 1) {
    const line = lines[index] ?? '';
    if (indentOf(line) === 2 && line.endsWith(': {')) {
      const match = KEY_LINE.exec(line);
      return match?.[1] ?? match?.[2];
    }
  }
  return undefined;
}

/** Removes the object block at `path` (its lines, and a JSDoc line or block right above it). */
export function removeCopyBlock(text: string, path: readonly string[]): string {
  const lines = text.split('\n');
  const range = blockRange(lines, path);
  if (range === undefined) return text;
  let [from] = range;
  if (lines[from - 1]?.trim().endsWith('*/') === true) {
    let doc = from - 1;
    while (doc > 0 && !(lines[doc] ?? '').trim().startsWith('/**')) doc -= 1;
    if (indentOf(lines[doc] ?? '') === indentOf(lines[from] ?? '')) from = doc;
  }
  return [...lines.slice(0, from), ...lines.slice(range[1] + 1)].join('\n');
}

/* ───────────── sections ───────────── */

export interface NewSection extends Section {
  /** The section component (`DemoSection`). */
  readonly component: string;
  /** Its copy block under `gallery` (holds `title` and the section's specimen copy). */
  readonly copyBlock: string;
  readonly title: string;
}

/** Plans a new section: its file, its place on the page and in the spec's SECTIONS, and its copy block. */
export function planSection(plan: Plan, name: string): NewSection {
  if (!KEBAB_CASE.test(name)) throw new GenError(`--section must be kebab-case (like chat-extras), got '${name}'`);
  const file = `${GALLERY.sections}/${name}.tsx`;
  if (plan.exists(file)) throw new GenError(`${file} exists but declares no <GallerySection name="${name}">`);
  const page = plan.read(GALLERY.page);
  const base = pascalCase(name).endsWith('Section') ? pascalCase(name) : `${pascalCase(name)}Section`;
  const component = [base, base.replace(/Section$/, 'GallerySection')].find(
    (candidate) => !new RegExp(`\\b${candidate}\\b`).test(page),
  );
  if (component === undefined) throw new GenError(`${GALLERY.page} already uses ${base}: pick another section name`);
  const copyBlock = freeKey(copyKeys(plan.read(GALLERY.copy), []), camelCase(name), 'Section');
  const title = sentenceCase(name);

  plan.create(file, sectionModule({ name, file, component, copyBlock, title }));
  plan.edit(GALLERY.page, (text) =>
    insertAtAnchor(
      insertAtAnchor(text, 'section-imports', `import { ${component} } from './sections/${name}.tsx';`, GALLERY.page),
      'sections',
      `<${component} />`,
      GALLERY.page,
    ),
  );
  plan.edit(GALLERY.spec, (text) => insertAtAnchor(text, 'gallery-sections', `'${name}',`, GALLERY.spec));
  plan.edit(GALLERY.copy, (text) =>
    insertAtAnchor(
      text,
      'gallery-copy',
      `${objectKey(copyBlock)}: {\n  title: '${title}',\n  // @gen:gallery-copy:${name}\n},`,
      GALLERY.copy,
    ),
  );
  return { name, file, component, copyBlock, title };
}

function sectionModule({ name, component, copyBlock, title }: NewSection): string {
  return `/**
 * The "${title}" gallery section, ${GENERATED_SECTION_MARK} ${name}.
 * Specimens go above the anchor; pnpm component:remove deletes the section again with its last specimen.
 */
import { t } from '../../../copy/index.ts';
import { GallerySection, Specimen } from '../GallerySection.tsx';

export function ${component}() {
  return (
    <GallerySection name="${name}" title={t('gallery.${copyBlock}.title')}>
      {/* @gen:specimens:${name} */}
    </GallerySection>
  );
}
`;
}

/**
 * When `section` is a generated section with no specimen left, plans its removal (file, page lines, SECTIONS entry,
 * copy block, baselines) and returns true.
 */
export function planEmptySectionRemoval(plan: Plan, section: Section): boolean {
  const text = plan.read(section.file);
  if (!text.includes(GENERATED_SECTION_MARK) || /<Specimen\b/.test(text)) return false;
  const copyBlock = /title=\{t\('gallery\.([\w$]+)\.title'\)\}/.exec(text)?.[1];
  plan.remove(section.file);
  plan.edit(GALLERY.page, (page) => {
    const { text: without, names } = removeImportsFrom(page, `./sections/${section.name}.tsx`);
    return names.reduce((result, name) => removeLines(result, (line) => line.trim() === `<${name} />`).text, without);
  });
  plan.edit(GALLERY.spec, (spec) => removeLines(spec, (line) => line.trim() === `'${section.name}',`).text);
  if (copyBlock !== undefined) plan.edit(GALLERY.copy, (copy) => removeCopyBlock(copy, [copyBlock]));
  const shot = new RegExp(`/(?:light|dark)-${section.name}-chromium-[\\w-]+\\.png$`);
  for (const png of plan.files([GALLERY.snapshots], (rel) => shot.test(rel))) plan.remove(png);
  return true;
}
