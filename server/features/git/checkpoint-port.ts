/**
 * The runtime's `CheckpointPort` over the session's tool host (A2.20). There is ONE checkpoint store: the tool
 * host's `checkpoint.*`, which keeps each checkpoint as a hidden ref `refs/cuck/checkpoints/<session>/<n>` when its
 * backend is `GitCheckpoints` (packages/tool-host/src/node/checkpoints.ts; `sessionCheckpoints` below builds one).
 * Rewind and per-hunk undo (A2.3, A2.16) call this port and nothing else.
 */
import type { CheckpointPort, CheckpointRef, ToolHostPort } from '../../../packages/agent-runtime/src/ports.ts';
import { GitCheckpoints } from '../../../packages/tool-host/src/node/checkpoints.ts';
import type { GitSpawn } from '../../../packages/tool-host/src/node/git.ts';
import type { Checkpoint } from '../../../packages/tool-host/src/protocol/tools.ts';

export class CheckpointPortError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'CheckpointPortError';
    this.code = code;
  }
}

/** The git store for one session's tool host (its backend's `checkpoints`). `spawn`: git in the sandbox. */
export function sessionCheckpoints(options: {
  readonly root: string;
  readonly sessionId: string;
  readonly env: Readonly<Record<string, string>>;
  readonly spawn?: GitSpawn;
}): GitCheckpoints {
  return new GitCheckpoints(options);
}

function refOf(sessionId: string, checkpoint: Checkpoint): CheckpointRef {
  return {
    checkpointId: checkpoint.checkpointId,
    sessionId,
    label: checkpoint.label,
    files: checkpoint.files.map((file) => file.path),
    createdAt: checkpoint.createdAt,
  };
}

/** `CheckpointPort` for `sessionId`, whose tool host is `host` (its checkpoints are that session's). */
export function checkpointPort(host: ToolHostPort, sessionId: string): CheckpointPort {
  const signal = (): AbortSignal => new AbortController().signal;
  const forSession = (requested: string): void => {
    if (requested !== sessionId) {
      throw new CheckpointPortError('refused', 'a session reads and makes only its own checkpoints');
    }
  };
  return {
    async create(request) {
      forSession(request.sessionId);
      const result = await host.call(
        {
          tool: 'checkpoint.create',
          input: { label: request.label, ...(request.paths === null ? {} : { paths: request.paths }) },
        },
        { signal: signal() },
      );
      if (!result.ok) throw new CheckpointPortError(result.error.code, result.error.message);
      return refOf(sessionId, result.output);
    },
    async restore(checkpointId) {
      const result = await host.call({ tool: 'checkpoint.restore', input: { checkpointId } }, { signal: signal() });
      if (!result.ok) throw new CheckpointPortError(result.error.code, result.error.message);
      return { restored: result.output.restored, deleted: result.output.deleted };
    },
    async list(requested) {
      forSession(requested);
      const result = await host.call({ tool: 'checkpoint.list', input: {} }, { signal: signal() });
      if (!result.ok) throw new CheckpointPortError(result.error.code, result.error.message);
      return result.output.checkpoints.map((checkpoint) => refOf(sessionId, checkpoint));
    },
  };
}
