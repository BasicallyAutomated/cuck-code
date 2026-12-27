/**
 * How a subagent looks: its role's icon, and its status's icon and tone. The status is told by shape (the icon) and
 * by words (its label) as well as by colour, never by colour alone (§ Subagents you can see).
 */
import type { IconName, Tone } from '@cuckcode/ui/internal/types.ts';
import type { SubagentStatus, SubagentSummary } from '../types.ts';

type SubagentRoleName = SubagentSummary['role'];

export const ROLE_ICON: Readonly<Record<SubagentRoleName, IconName>> = {
  explorer: 'search',
  coder: 'code',
  verifier: 'test',
  researcher: 'knowledge',
  designer: 'brush',
  reviewer: 'review',
};

export const STATUS_ICON: Readonly<Record<SubagentStatus, IconName>> = {
  starting: 'pending',
  working: 'run',
  waiting_on_you: 'permissionAsk',
  waiting_for_machine: 'server',
  done: 'success',
  failed: 'error',
  stopped: 'stop',
};

export const STATUS_TONE: Readonly<Record<SubagentStatus, Tone>> = {
  starting: 'neutral',
  working: 'accent',
  waiting_on_you: 'warning',
  waiting_for_machine: 'neutral',
  done: 'success',
  failed: 'danger',
  stopped: 'neutral',
};

export const SUPERVISOR_TONE = { green: 'success', amber: 'warning', red: 'danger' } as const satisfies Readonly<
  Record<'green' | 'amber' | 'red', Tone>
>;

export const isFinished = (status: SubagentStatus): boolean =>
  status === 'done' || status === 'failed' || status === 'stopped';
