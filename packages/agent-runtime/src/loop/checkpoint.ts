/**
 * The turn's checkpoints, only through `CheckpointPort` (A2.16, A2.20): one before the turn's first step (its rewind
 * point, shown as the contract's checkpoint card) and one at a drain's step boundary. A failed checkpoint is a missing
 * rewind point, never a reason to refuse or fail the turn.
 */
import type { RuntimePorts } from '../ports.ts';
import type { AgentSession } from '../types.ts';
import type { TurnIo } from './io.ts';

/**
 * Where the tool host keeps a checkpoint's commit (packages/tool-host/src/node/checkpoints.ts › CHECKPOINT_REF_PREFIX;
 * a test holds the two equal): `refs/cuck/checkpoints/<checkpointId>`, a ref `git diff` takes as a base.
 */
export const CHECKPOINT_REF_PREFIX = 'refs/cuck/checkpoints';

/** The git ref of a checkpoint (its id is `<session>/<n>`). */
export const checkpointRef = (checkpointId: string): string => `${CHECKPOINT_REF_PREFIX}/${checkpointId}`;

/**
 * A turn's checkpoint as the card names it: the first words of what the turn was asked (the card read
 * "Checkpoint 147f8aa0-eda6-…", a raw turn id; overnight 2026-11-19), the turn id only when it was asked nothing.
 */
export function checkpointLabel(input: string, turnId: string): string {
  const line = input.trim().split('\n')[0]?.replace(/\s+/g, ' ') ?? '';
  if (line === '') return turnId;
  return line.length > 60 ? `${line.slice(0, 59).trimEnd()}…` : line;
}

/** The checkpoint a new turn starts from, announced as a card; null when there is no port or it failed. */
export async function turnCheckpoint(
  ports: RuntimePorts,
  session: AgentSession,
  turnId: string,
  io: TurnIo,
  input = '',
): Promise<string | null> {
  if (ports.checkpoints === null) return null;
  try {
    const checkpoint = await ports.checkpoints.create({
      sessionId: session.id,
      label: checkpointLabel(input, turnId),
      paths: null,
    });
    // The contract's checkpoint card (src/api/contract/agent-parts.ts › CheckpointPart): restorable from the view.
    const part = {
      type: 'checkpoint' as const,
      id: checkpoint.checkpointId,
      checkpointId: checkpoint.checkpointId,
      label: checkpoint.label,
      files: checkpoint.files,
      createdAt: new Date(checkpoint.createdAt).toISOString(),
      restoredAt: null,
    };
    io.emit({ type: 'part', turnId, part });
    return checkpoint.checkpointId;
  } catch {
    return null;
  }
}

/** A drain checkpoints the tree at the step boundary, so the work done so far has a rewind point of its own. */
export async function drainCheckpoint(ports: RuntimePorts, session: AgentSession, turnId: string): Promise<void> {
  if (ports.checkpoints === null) return;
  try {
    await ports.checkpoints.create({ sessionId: session.id, label: `${turnId}:drain`, paths: null });
  } catch {
    // best effort: the journal is what resumes the turn
  }
}
