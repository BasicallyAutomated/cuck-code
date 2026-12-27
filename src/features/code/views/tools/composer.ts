/**
 * The composer's own entry points for A2.17 (Claude Code's `/model`, `/effort` and `#`), framework-free:
 *
 *  - `/model <id>` picks the model every later message of the session asks for; `/model auto` asks for main-turn
 *    Auto (the routing ladder picks each message's model and effort, even with the session's routing off);
 *    `/model default` drops the pick (Auto while the session's routing is on, else the app's default model);
 *    `/model` alone says what is picked.
 *  - `/effort low|medium|high|max` (`default`) does the same for how hard the model thinks.
 *  - A message that starts with `#` is not sent: its one line goes into the project's instruction file, where
 *    `quickAdd` puts it (CLAUDE.md, else AGENTS.md, else a new CLAUDE.md); `#local` puts it in CLAUDE.local.md
 *    (`#user` is refused here: the person's own file is on their machine, the CLI's to write). The
 *    file is written through the workspace backend against the etag it was read at, so a concurrent change is refused,
 *    never overwritten. The next turn reads it (the server loads the instruction files at every turn).
 */
import { parseQuickNote, quickAdd, type InstructionSource } from '@cuckcode/agent-runtime/instructions';
import {
  AUTO_MODEL_ID,
  CODE_EFFORTS,
  type CodeEffort,
  type CodeFile,
  type WriteCodeFileRequest,
} from '../../../../api/contract/index.ts';

export { parseQuickNote };

export type QuickNote = NonNullable<ReturnType<typeof parseQuickNote>>;

/** `/effort`'s argument: an effort, `null` (back to the router's choice), `show`, or `invalid`. */
export function parseEffort(text: string): CodeEffort | null | 'show' | 'invalid' {
  const value = text.trim().toLowerCase();
  if (value === '') return 'show';
  if (value === 'default' || value === 'auto') return null;
  return (CODE_EFFORTS as readonly string[]).includes(value) ? (value as CodeEffort) : 'invalid';
}

/**
 * `/model`'s argument: show what is picked, or pick a model id (`auto`: main-turn Auto; `null`: no pick, so the
 * session's routing decides).
 */
export function parseModel(
  text: string,
): { readonly kind: 'show' } | { readonly kind: 'pick'; readonly modelId: string | null } {
  const value = text.trim();
  if (value === '') return { kind: 'show' };
  if (value.toLowerCase() === AUTO_MODEL_ID) return { kind: 'pick', modelId: AUTO_MODEL_ID };
  return { kind: 'pick', modelId: value.toLowerCase() === 'default' ? null : value };
}

/** What `#` needs of the workspace: read a file, write it against the etag read. */
export interface NoteBackend {
  readFile(path: string): Promise<CodeFile>;
  writeFile(body: WriteCodeFileRequest): Promise<unknown>;
}

/** An `InstructionSource` over the workspace backend; a missing file reads as none, a partial read is refused. */
export function backendInstructionSource(backend: NoteBackend): InstructionSource {
  const etags = new Map<string, string>();
  return {
    async read(path) {
      let file: CodeFile;
      try {
        file = await backend.readFile(path);
      } catch {
        return null;
      }
      if (file.binary || file.truncated) throw new Error(`${path} is too large or not text to add a line to here`);
      etags.set(path, file.etag);
      return file.content;
    },
    glob: () => Promise.resolve([]),
    readUser: () => Promise.resolve(null),
    async write(path, content) {
      await backend.writeFile({ path, content, baseEtag: etags.get(path) ?? null });
    },
  };
}

/** Adds the note; resolves to the file it went to and whether that file is new. */
export function addQuickNote(
  backend: NoteBackend,
  note: QuickNote,
): Promise<{ readonly path: string; readonly created: boolean }> {
  return quickAdd(backendInstructionSource(backend), note.scope, note.note);
}
