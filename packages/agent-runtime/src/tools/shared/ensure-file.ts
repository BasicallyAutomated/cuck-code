/**
 * Write a runtime file into the project only when it is not already there with this exact content (backlog
 * tool-runtime-files-rewrite-in-project): a rewrite of identical content still bumps the file's mtime, so the tool
 * files under the app folder looked changed after every browser or screenshot call.
 */
import { hostCall } from './host-call.ts';
import type { AgentToolContext, AgentToolResult } from '../types.ts';

/** The etag a path had when it last held `source` (the host's etag of identical bytes is identical anywhere). */
const known = new Map<string, { readonly source: string; readonly etag: string }>();

export async function ensureFile(
  context: AgentToolContext,
  path: string,
  source: string,
): Promise<AgentToolResult<null>> {
  const stat = await hostCall(context, 'fs.stat', { path });
  const etag = stat.ok ? stat.value.etag : null;
  if (etag !== null) {
    const seen = known.get(path);
    if (seen?.source === source && seen.etag === etag) return { ok: true, value: null };
    const read = await hostCall(context, 'fs.read', { path });
    if (read.ok && read.value.content === source) {
      known.set(path, { source, etag });
      return { ok: true, value: null };
    }
  }
  const written = await hostCall(context, 'fs.write', { path, content: source, baseEtag: etag });
  if (!written.ok) return written;
  known.set(path, { source, etag: written.value.etag });
  return { ok: true, value: null };
}
