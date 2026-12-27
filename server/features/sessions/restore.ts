/**
 * Putting a server session's files back as they were at one of its checkpoints (A2.3's restore, A2.16's rewind),
 * through `CheckpointPort` only (A2.20's hidden refs).
 *
 * A turn's checkpoint is taken BEFORE the turn changes anything, by a tool host opened for that turn: it cannot know
 * which files the turn is about to write, so its manifest lists none of them. So the session's host takes a
 * PRE-WRITE checkpoint of each file the first time a turn writes, edits, moves or deletes it (`snapshotting` below,
 * labelled `PRE_WRITE`). Restoring to checkpoint X restores every pre-write checkpoint made after X, newest first (so
 * for each file the OLDEST one, its state at X, wins), then X itself. A file a command changed (`cmd.run`) has no
 * pre-write checkpoint: only the file tools are covered.
 */
import type { CheckpointPort, ToolHostPort } from '@cuckcode/agent-runtime';

/** The label of a pre-write checkpoint (never shown as a card). */
export const PRE_WRITE = 'pre-write';

/** The file paths a file-tool call changes, or [] for any other call. */
function pathsWritten(call: Parameters<ToolHostPort['call']>[0]): readonly string[] {
  const input = call.input as Readonly<Record<string, unknown>>;
  const text = (key: string): string[] => (typeof input[key] === 'string' ? [input[key]] : []);
  switch (call.tool) {
    case 'fs.write':
    case 'fs.edit':
    case 'fs.delete':
      return text('path');
    case 'fs.move':
      return [...text('from'), ...text('to')];
    default:
      return [];
  }
}

/**
 * A tool host that takes a pre-write checkpoint of each path the first time a call of this host changes it (one host
 * is one turn). A failed snapshot never refuses the write: it is a missing restore point, like a failed checkpoint.
 */
export function snapshotting<H extends ToolHostPort>(host: H, checkpoints: CheckpointPort, sessionId: string): H {
  const seen = new Set<string>();
  return {
    ...host,
    async call(call, options) {
      const fresh = pathsWritten(call).filter((path) => !seen.has(path));
      if (fresh.length > 0) {
        for (const path of fresh) seen.add(path);
        await checkpoints.create({ sessionId, label: PRE_WRITE, paths: fresh }).catch(() => undefined);
      }
      return host.call(call, options);
    },
  };
}

/** Restores the session's files to checkpoint `checkpointId`: what was restored and deleted, each path once. */
export async function restoreTo(
  checkpoints: CheckpointPort,
  sessionId: string,
  checkpointId: string,
): Promise<{ readonly restored: readonly string[]; readonly deleted: readonly string[] }> {
  const all = await checkpoints.list(sessionId);
  const at = all.findIndex((ref) => ref.checkpointId === checkpointId);
  const later = at < 0 ? [] : all.slice(at + 1).filter((ref) => ref.label === PRE_WRITE);
  const restored = new Set<string>();
  const deleted = new Set<string>();
  for (const ref of [...later.reverse(), { checkpointId }]) {
    const result = await checkpoints.restore(ref.checkpointId);
    for (const path of result.restored) {
      restored.add(path);
      deleted.delete(path);
    }
    for (const path of result.deleted) {
      deleted.add(path);
      restored.delete(path);
    }
  }
  return { restored: [...restored].sort(), deleted: [...deleted].sort() };
}
