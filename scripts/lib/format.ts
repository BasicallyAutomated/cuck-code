/**
 * Generated JSON/YAML/Markdown goes through Prettier with the repo's own config, so `brand:check` and
 * `format:check` can never disagree about the same file (a hand-rolled serializer would fight Prettier's
 * array/object layout on every sync).
 */
import path from 'node:path';
import * as prettier from 'prettier';
import { REPO_ROOT } from './paths.ts';

const FORMATTABLE = /\.(?:json|ya?ml|md)$/i;

/** Formats `text` as the repo file at `relPath` would be formatted (config resolved from the repo, not --out). */
export async function formatForRepo(relPath: string, text: string): Promise<string> {
  if (!FORMATTABLE.test(relPath)) return text;
  const config = (await prettier.resolveConfig(path.join(REPO_ROOT, relPath), { editorconfig: true })) ?? {};
  return prettier.format(text, { ...config, filepath: relPath });
}
