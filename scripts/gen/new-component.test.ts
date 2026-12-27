/**
 * new:component's section → category map (SECTION_CATEGORY): every section it names exists in the gallery, and
 * every `pnpm new:component … --category <c> --section <s>` the docs show pairs a section with the category it
 * implies (so the same command without `--category` does the same thing). It would have caught `coding-parts`.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CATEGORIES, SECTION_CATEGORY } from './new-component.ts';

const ROOT = join(import.meta.dirname, '../..');
const SECTIONS_DIR = join(ROOT, 'src/features/dev-gallery/sections');

function markdownFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return markdownFiles(path);
    return entry.name.endsWith('.md') ? [path] : [];
  });
}

/** The gallery's section names (`<GallerySection name="…">` in the section files). */
const sections = new Set(
  readdirSync(SECTIONS_DIR).flatMap((file) =>
    [...readFileSync(join(SECTIONS_DIR, file), 'utf8').matchAll(/<GallerySection name="([a-z0-9-]+)"/gu)].map(
      (match) => match[1] ?? '',
    ),
  ),
);

describe('new:component SECTION_CATEGORY', () => {
  it('names existing gallery sections, each implying a known category', () => {
    for (const [section, category] of Object.entries(SECTION_CATEGORY)) {
      expect(sections.has(section), `${section} is not a gallery section`).toBe(true);
      expect(Object.keys(CATEGORIES)).toContain(category);
    }
  });

  it('every section a doc pairs with a category implies that category', () => {
    const files = [...markdownFiles(join(ROOT, 'docs')), join(ROOT, 'AGENTS.md')];
    const pairs: string[] = [];
    for (const file of files) {
      for (const [command] of readFileSync(file, 'utf8').matchAll(/new:component [^`|\n]*/gu)) {
        const category = /--category ([a-z]+)/u.exec(command)?.[1];
        const section = /--section ([a-z0-9-]+)/u.exec(command)?.[1];
        if (category === undefined || section === undefined || !sections.has(section)) continue;
        pairs.push(section);
        expect(SECTION_CATEGORY[section], `${relative(ROOT, file)}: --section ${section}`).toBe(category);
      }
    }
    // The recipes do show such commands (the test is not vacuous).
    expect(pairs).toContain('coding-parts');
  });
});
