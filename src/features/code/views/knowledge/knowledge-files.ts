/** The files `/init` writes under the project data folder's `knowledge/` (the runtime's `knowledgePaths`, which the app does not import). */
import { brand } from '#brand';
import { projectFolderOf } from '../../../../lib/kebab.ts';
import { ApiRequestError } from '../../../../api/index.ts';
import type { CodeFile } from '../../../../api/contract/index.ts';

const KNOWLEDGE_DIR = `${projectFolderOf(brand.app)}/knowledge`;

export const KNOWLEDGE_FILES = [
  { kind: 'brief', path: `${KNOWLEDGE_DIR}/brief.md` },
  { kind: 'moduleMap', path: `${KNOWLEDGE_DIR}/module-map.md` },
  { kind: 'glossary', path: `${KNOWLEDGE_DIR}/glossary.md` },
  { kind: 'commands', path: `${KNOWLEDGE_DIR}/commands.md` },
  { kind: 'onboarding', path: `${KNOWLEDGE_DIR}/onboarding.md` },
] as const;

export interface KnowledgeDoc {
  readonly kind: (typeof KNOWLEDGE_FILES)[number]['kind'];
  readonly path: string;
  /** The text, or null when the file is not there (not created yet). */
  readonly content: string | null;
}

/** Reads each knowledge file; a file that is not there is `null`, any other failure is thrown to the view. */
export async function readKnowledge(read: (path: string) => Promise<CodeFile>): Promise<readonly KnowledgeDoc[]> {
  const docs: KnowledgeDoc[] = [];
  for (const file of KNOWLEDGE_FILES) {
    try {
      const found = await read(file.path);
      docs.push({ ...file, content: found.binary ? null : found.content });
    } catch (error) {
      if (isMissing(error)) docs.push({ ...file, content: null });
      else throw error;
    }
  }
  return docs;
}

/**
 * A file that is not there: the API's error carries its code in `body.code` (ApiRequestError, the engine's 404
 * `not_found`); a local backend may reject with a plain error tagged `code` or `status`.
 */
function isMissing(error: unknown): boolean {
  if (error instanceof ApiRequestError) return error.body.code === 'not_found';
  const tagged = typeof error === 'object' && error !== null ? (error as { code?: unknown; status?: unknown }) : {};
  return tagged.code === 'not_found' || tagged.status === 404;
}
