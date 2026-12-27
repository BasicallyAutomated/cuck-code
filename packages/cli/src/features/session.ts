/**
 * What a run adds around the first host and the first message (A5.15): the extra folders, the output style, the
 * appended text, the queue, the status line. Everything that can be wrong with them is refused at start with a
 * usage error, before anything runs.
 */
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import type { RunOptions } from '../args.ts';
import { PROJECT_DIR } from '../brand.ts';
import type { Settings } from '../config.ts';
import { say } from '../copy.ts';
import { CliError, EXIT } from '../exit.ts';
import type { DirectoryHost } from './directories.ts';
import { MessageQueue } from './queue.ts';
import {
  DEFAULT_STYLE,
  findStyle,
  loadStyles,
  standingBlock,
  StandingSender,
  type OutputStyle,
  type StyleFiles,
} from './standing.ts';

export const nodeStyleFiles: StyleFiles = {
  async list(folder) {
    try {
      return await readdir(folder);
    } catch {
      return [];
    }
  },
  async read(file) {
    try {
      return await readFile(file, 'utf8');
    } catch {
      return null;
    }
  },
};

/** What the session was started with and what changes while it runs. */
export interface SessionExtras {
  style: OutputStyle | null;
  append: string | null;
  readonly sender: StandingSender;
  readonly queue: MessageQueue;
  readonly styles: readonly OutputStyle[];
}

const usage = (message: string): CliError => new CliError(EXIT.usage, say('errors.usage', { message }));

export async function prepareExtras(
  options: RunOptions,
  settings: Settings,
  folders: { readonly user: string; readonly project: string },
  cwd: string,
  files: StyleFiles = nodeStyleFiles,
): Promise<SessionExtras> {
  const styles = await loadStyles(files, folders);
  const wanted = options.outputStyle ?? settings.outputStyle ?? DEFAULT_STYLE;
  const style = findStyle(styles, wanted);
  if (style === null)
    throw usage(say('errors.unknownStyle', { name: wanted, list: styles.map((entry) => entry.name).join(', ') }));
  let append = options.appendSystemPrompt;
  if (options.appendSystemPromptFile !== null) {
    const file = path.resolve(cwd, options.appendSystemPromptFile);
    append = await files.read(file);
    if (append === null) throw usage(say('errors.appendFile', { path: file }));
  }
  return { style, append, sender: new StandingSender(), queue: new MessageQueue(), styles };
}

export const projectStylesFolder = (root: string): string => path.join(root, PROJECT_DIR, 'output-styles');

/** `--add-dir` entries, added in order; a bad one stops the start. */
export async function addStartFolders(host: DirectoryHost, dirs: readonly string[], cwd: string): Promise<void> {
  for (const dir of dirs) {
    const result = await host.add(path.resolve(cwd, dir));
    if (!result.ok && result.failure === 'not-a-folder') throw usage(say('errors.addDir', { path: result.root }));
  }
}

/** The message to send: the person's text, with the standing block on top when it is new or changed. */
export function standingPrompt(extras: SessionExtras, host: DirectoryHost, prompt: string): string {
  const block = standingBlock({
    style: extras.style,
    append: extras.append,
    directories: host.directories,
    cwd: host.cwd,
  });
  return extras.sender.wrap(prompt, block);
}
