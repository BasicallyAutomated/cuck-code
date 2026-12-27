/**
 * A surface profile (§ One agent runtime): LLM Chat's turn and the Code tab's session are one runtime with two
 * profiles, differing only in their default tools, their layout and whether a sandbox is attached.
 */
import type { Mode, ProfileName } from '../types.ts';

export interface SurfaceProfile {
  readonly name: ProfileName;
  /** The tool folders a session of this profile is offered by default (`tools/<folder>`); `find_tools` always. */
  readonly toolFolders: readonly string[];
  /** How a host lays the session out: the IDE (editor, panels, the agent column) or one conversation. */
  readonly layout: 'ide' | 'conversation';
  /**
   * `attached`: the session has its sandbox (or local tool host) from the start; `borrowed`: none until a request
   * needs one, then a temporary sandbox is started and kept or handed to a full project (A2.10).
   */
  readonly sandbox: 'attached' | 'borrowed';
  /** The mode a new session starts in, before the person's ceiling lowers it. */
  readonly defaultMode: Mode;
  /** Steps a turn may take before it stops and says so (a runaway guard, not a budget). */
  readonly maxStepsPerTurn: number;
  /** Turns of history the model is given (older ones are what compaction, A2.16, summarises). */
  readonly historyTurns: number;
  /**
   * What the model is told, after "no tool named …", when it calls a tool this surface does not offer (a projectless
   * chat's "this chat has no folder"). Absent: only that line.
   */
  readonly unofferedTool?: string;
}
