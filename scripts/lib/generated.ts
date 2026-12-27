/**
 * The GENERATED marker. brand-sync stamps it on every brand-derived text file whose format allows comments,
 * so readers see at a glance that hand edits will be overwritten. It is informational only: brand-audit
 * exempts what the sync manifest lists (which brand-sync --check diffs), never a file for carrying the header.
 */

export const BRAND_SOURCE = 'brand/brand.config.ts';

/** The exact phrase the audit looks for. Keep it stable: changing it un-skips every generated file. */
export const GENERATED_MARKER = `GENERATED from ${BRAND_SOURCE} — do not edit`;

/** One-line header text (wrapped in the target format's comment syntax by the helpers below). */
export const GENERATED_HEADER = `${GENERATED_MARKER}. Change the brand file, then run \`pnpm brand:sync\`.`;

export const hashComment = (text: string = GENERATED_HEADER): string => `# ${text}`;

/** HTML/XML/SVG/Markdown comment. `--` is illegal inside XML comments, so it is broken up defensively. */
export const xmlComment = (text: string = GENERATED_HEADER): string => `<!-- ${text.replaceAll('--', '- -')} -->`;

/** How many leading lines may hold the header (XML declarations and shebangs come first). */
const HEADER_WINDOW = 5;

export function hasGeneratedHeader(text: string): boolean {
  return text.split('\n', HEADER_WINDOW).some((line) => line.includes(GENERATED_MARKER));
}

/** `<!-- brand:<name>:start -->` … `<!-- brand:<name>:end -->`: a generated block inside a hand-written file. */
export const regionStart = (name: string): string => `<!-- brand:${name}:start -->`;
export const regionEnd = (name: string): string => `<!-- brand:${name}:end -->`;

export interface RegionBounds {
  /** Index of the first character after the start marker. */
  readonly innerStart: number;
  /** Index of the end marker. */
  readonly innerEnd: number;
}

export function findRegion(text: string, name: string): RegionBounds | undefined {
  const start = text.indexOf(regionStart(name));
  if (start === -1) return undefined;
  const innerStart = start + regionStart(name).length;
  const innerEnd = text.indexOf(regionEnd(name), innerStart);
  if (innerEnd === -1) throw new Error(`found ${regionStart(name)} without a matching ${regionEnd(name)}`);
  return { innerStart, innerEnd };
}

/**
 * Replaces the region body; the markers stay on their own lines. The blank line before the end marker is
 * what Prettier's markdown printer wants after a block (regions live in markdown docs).
 */
export function replaceRegion(text: string, name: string, body: string): string {
  const bounds = findRegion(text, name);
  if (!bounds) return text;
  return `${text.slice(0, bounds.innerStart)}\n${body.trimEnd()}\n\n${text.slice(bounds.innerEnd)}`;
}
