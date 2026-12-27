/**
 * Read access to a repository tree (the real one, or a generator's copy) for the system map: files, listings and the
 * app's own modules, imported from that tree.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export class Repo {
  readonly root: string;
  readonly #texts = new Map<string, string>();
  readonly #listings = new Map<string, string[]>();

  constructor(root: string) {
    this.root = root;
  }

  abs(rel: string): string {
    return path.join(this.root, rel);
  }

  exists(rel: string): boolean {
    return existsSync(this.abs(rel));
  }

  isDirectory(rel: string): boolean {
    return this.exists(rel) && statSync(this.abs(rel)).isDirectory();
  }

  read(rel: string): string {
    let text = this.#texts.get(rel);
    if (text === undefined) {
      text = readFileSync(this.abs(rel), 'utf8');
      this.#texts.set(rel, text);
    }
    return text;
  }

  /** Every file under `dir` (repo-relative, forward slashes, sorted); none when it does not exist. */
  files(dir: string): string[] {
    let listing = this.#listings.get(dir);
    if (listing === undefined) {
      listing = this.isDirectory(dir)
        ? readdirSync(this.abs(dir), { recursive: true, encoding: 'utf8' })
            .map((file) => `${dir}/${file.split(path.sep).join('/')}`)
            .filter((file) => !file.includes('/node_modules/') && statSync(this.abs(file)).isFile())
            .sort()
        : [];
      this.#listings.set(dir, listing);
    }
    return listing;
  }

  /** Every TS/TSX source file under `dir`. */
  sources(dir: string): string[] {
    return this.files(dir).filter((file) => /\.tsx?$/.test(file));
  }

  /** A module of this tree (TS run by Node's type stripping). */
  async import(rel: string): Promise<Record<string, unknown>> {
    return (await import(pathToFileURL(this.abs(rel)).href)) as Record<string, unknown>;
  }
}

/** GitHub's heading anchor: lower case, punctuation dropped, spaces to hyphens. */
export function headingAnchor(heading: string): string {
  return heading
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s/g, '-');
}

/** The anchors of every heading of a markdown text (fenced code skipped). */
export function headingAnchors(markdown: string): Set<string> {
  const anchors = new Set<string>();
  let fenced = false;
  for (const line of markdown.split('\n')) {
    if (/^\s*(?:`{3,}|~{3,})/.test(line)) fenced = !fenced;
    if (fenced) continue;
    const heading = /^#{1,6}\s+(.+?)\s*#*\s*$/.exec(line)?.[1];
    if (heading !== undefined) anchors.add(headingAnchor(heading.replace(/`/g, '')));
  }
  return anchors;
}
