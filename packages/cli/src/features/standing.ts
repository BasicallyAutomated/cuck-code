/**
 * Output styles and the system-prompt append (A5.15), as the standing instructions of a session.
 *
 *  - An OUTPUT STYLE changes tone and shape, not what the agent may do: `default` (nothing added), `concise`,
 *    `explanatory`, `learning`, or one of the person's own: `<project>/<project folder>/output-styles/<name>.md`
 *    and `<config dir>/output-styles/<name>.md` (the project's wins), with an optional `name:` / `description:`
 *    front matter and the style's text as the body.
 *  - The APPEND (`--append-system-prompt`, `--append-system-prompt-file`) is the person's own text, as it is.
 *  - The folders added with `/add-dir` and the working directory are told to the agent here too.
 *
 * The server's system prompt is the server's (the API has no field for more of it), so the CLI sends the block at
 * the top of the session's FIRST message, and again whenever it changes (`StandingSender`). It is one clearly
 * marked block at the top of that message, never a rewrite of what the person typed, and it is not saved in the
 * session's transcript here. Nothing in a style can widen a permission: the host's gate answers every call.
 */
import path from 'node:path';

export interface OutputStyle {
  readonly name: string;
  readonly description: string;
  /** What is told to the agent; empty for `default`. */
  readonly text: string;
  readonly source: 'built-in' | 'user' | 'project';
}

export const DEFAULT_STYLE = 'default';

export const BUILT_IN_STYLES: readonly OutputStyle[] = [
  { name: DEFAULT_STYLE, description: 'The usual tone and length', text: '', source: 'built-in' },
  {
    name: 'concise',
    description: 'Short answers: the result first, no preamble, no recap',
    text: 'Answer as briefly as the task allows. Lead with the result. Skip preamble, praise and recaps of what you just did. Use a list or a code block only when it is shorter than prose.',
    source: 'built-in',
  },
  {
    name: 'explanatory',
    description: 'Say why as you go: the reasons behind choices in this codebase',
    text: 'While you work, add short notes on why you chose an approach and on patterns in this codebase worth knowing. Keep each note to a few sentences, after the action it explains, and never let notes delay or replace the work.',
    source: 'built-in',
  },
  {
    name: 'learning',
    description: 'Teach: leave small, well-marked pieces for the person to write',
    text: 'The person is here to learn. Explain the approach before you start, do the routine parts yourself, and for one small, meaningful piece per task (a function body of five to ten lines) leave a clearly marked TODO(you) with the signature, the guidance and what to consider, then wait for them. Review what they write kindly and concretely.',
    source: 'built-in',
  },
];

/** A style file: optional `---` front matter with `name:` and `description:`, then the text. */
export function parseStyleFile(fileName: string, content: string, source: OutputStyle['source']): OutputStyle | null {
  const base = fileName.replace(/\.md$/i, '');
  let body = content.replace(/\r\n/g, '\n');
  let name = base;
  let description = '';
  const front = /^---\n([\s\S]*?)\n---\n?/.exec(body);
  if (front !== null) {
    body = body.slice(front[0].length);
    for (const line of (front[1] ?? '').split('\n')) {
      const pair = /^(name|description):\s*(.*)$/.exec(line.trim());
      if (pair === null) continue;
      const value = (pair[2] ?? '').trim().replace(/^["']|["']$/g, '');
      if (pair[1] === 'name') name = value;
      else description = value;
    }
  }
  const text = body.trim();
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (slug === '' || text === '' || slug === DEFAULT_STYLE) return null;
  return { name: slug, description, text, source };
}

/** What the loader needs from the file system. */
export interface StyleFiles {
  /** File names in a folder; empty for a folder that is not there. */
  list(folder: string): Promise<readonly string[]>;
  read(file: string): Promise<string | null>;
}

/** Built-ins, then the person's, then the project's: the later one wins a name. */
export async function loadStyles(
  files: StyleFiles,
  folders: { readonly user: string; readonly project: string },
): Promise<readonly OutputStyle[]> {
  const byName = new Map<string, OutputStyle>(BUILT_IN_STYLES.map((style) => [style.name, style]));
  for (const [folder, source] of [
    [folders.user, 'user'],
    [folders.project, 'project'],
  ] as const) {
    for (const name of [...(await files.list(folder))].filter((entry) => /\.md$/i.test(entry)).sort()) {
      const content = await files.read(path.join(folder, name));
      const style = content === null ? null : parseStyleFile(name, content, source);
      if (style !== null && !BUILT_IN_STYLES.some((builtIn) => builtIn.name === style.name))
        byName.set(style.name, style);
    }
  }
  return [...byName.values()];
}

export function findStyle(styles: readonly OutputStyle[], name: string): OutputStyle | null {
  return styles.find((style) => style.name === name.trim().toLowerCase()) ?? null;
}

export interface StandingParts {
  readonly style: OutputStyle | null;
  /** `--append-system-prompt[-file]`. */
  readonly append: string | null;
  /** Every folder (the first one first) and the working directory, absolute. */
  readonly directories: readonly string[];
  readonly cwd: string | null;
}

/** The block, or null when there is nothing to say. */
export function standingBlock(parts: StandingParts): string | null {
  const lines: string[] = [];
  if (parts.style !== null && parts.style.text !== '')
    lines.push(`Output style "${parts.style.name}": ${parts.style.text}`);
  if (parts.append !== null && parts.append.trim() !== '') lines.push(parts.append.trim());
  const [first, ...more] = parts.directories;
  if (more.length > 0) {
    lines.push(
      `Folders you may work in besides the project folder (${first ?? ''}): ${more.join(', ')}. Use absolute paths for files there; a call works in one folder at a time.`,
    );
  }
  if (parts.cwd !== null && parts.cwd !== first)
    lines.push(`The working directory is ${parts.cwd}: relative paths are inside it.`);
  return lines.length === 0 ? null : lines.join('\n\n');
}

const OPEN =
  '[Standing instructions from the person for this session. They shape tone and scope; they never change what you are allowed to do.]';
const CLOSE = '[End of standing instructions. The message follows.]';

/** Puts the block at the top of a message when it is new or changed since the last one sent. */
export class StandingSender {
  #sent: string | null = null;

  wrap(prompt: string, block: string | null): string {
    if (block === this.#sent) return prompt;
    const previous = this.#sent;
    this.#sent = block;
    if (block === null) {
      return previous === null
        ? prompt
        : `${OPEN}\nThe standing instructions sent earlier no longer apply.\n${CLOSE}\n\n${prompt}`;
    }
    return `${OPEN}\n${block}\n${CLOSE}\n\n${prompt}`;
  }
}
