/**
 * A task's risk, from signals a host can count (A2b.16; § Choosing the model › Signals): the tripwires its files
 * touch, its size, the files it touches (schema, security, migrations, concurrency), its earlier failures, and the
 * risky actions it takes. Pure and deterministic: the same signals always give the same risk and reasons, so the
 * crew card's "why" can be checked. A Fast classifier may RAISE it (./classifier.ts), never lower it.
 */
import { matchesGlob, normalizeRelative } from '../planning/paths.ts';
import type { Tripwire } from '../types.ts';
import type { CheckKind } from './kinds.ts';

export const RISK_LEVELS = ['low', 'medium', 'high'] as const;
export type RiskLevel = (typeof RISK_LEVELS)[number];

export const riskRank = (level: RiskLevel): number => RISK_LEVELS.indexOf(level);
export const maxRisk = (a: RiskLevel, b: RiskLevel): RiskLevel => (riskRank(a) >= riskRank(b) ? a : b);

/** An action whose checks are never skipped, whatever the preset (§ Permission modes; Direct/Full on a machine). */
export const RISKY_ACTIONS = ['push', 'deploy', 'fullAccess'] as const;
export type RiskyAction = (typeof RISKY_ACTIONS)[number];

export interface TaskSignals {
  /** Root-relative paths the task changes or is planned to change. */
  readonly files: readonly string[];
  /** Lines it changes (added + removed); null when not known yet (a task about to start). */
  readonly linesChanged: number | null;
  /** The tripwires (by id) its files or commands set off. */
  readonly tripwireIds: readonly string[];
  /** Times this task (or its earlier attempts) failed the verifier or was marked stuck. */
  readonly earlierFailures: number;
  readonly riskyActions: readonly RiskyAction[];
  /** The checks the task's ledger line names in its proof (a line's T1), which always run. */
  readonly proofRequires: readonly CheckKind[];
  /** Whether the task added or changed tests (mutation testing has something to run). */
  readonly addsTests: boolean;
}

export type RiskReasonCode =
  | 'tripwire'
  | 'sensitive_path'
  | 'many_files'
  | 'some_files'
  | 'large_change'
  | 'earlier_failures'
  | 'risky_action'
  | 'classifier'
  | 'small_change';

export interface RiskReason {
  readonly code: RiskReasonCode;
  /** What the reason is about: a count, a path, a tripwire id, an action. */
  readonly detail: string;
  readonly level: RiskLevel;
}

export interface TaskRisk {
  readonly level: RiskLevel;
  readonly reasons: readonly RiskReason[];
}

/** Paths whose changes are hard to undo or easy to get wrong (§ Choosing the model: schema, security, concurrency). */
export const SENSITIVE_PATHS: readonly string[] = [
  '**/migrations/**',
  '**/*.sql',
  '**/schema.prisma',
  '**/auth/**',
  '**/security/**',
  '**/crypto/**',
  '**/tenancy*',
  '**/permissions*',
  '**/*lock*.ts',
];

export const SIZE = { someFiles: 3, manyFiles: 9, largeLines: 400, smallLines: 60 } as const;

/** The tripwires (by id) whose path glob one of the files matches. */
export function tripwiresTouched(tripwires: readonly Tripwire[], files: readonly string[]): string[] {
  const paths = files.map(normalizeRelative).filter((path): path is string => path !== null);
  return tripwires
    .filter((tripwire) => {
      const glob = tripwire.trigger.pathGlob;
      return glob !== undefined && paths.some((path) => matchesGlob(glob, path));
    })
    .map((tripwire) => tripwire.id);
}

export function assessRisk(signals: TaskSignals): TaskRisk {
  const reasons: RiskReason[] = [];
  for (const id of signals.tripwireIds) reasons.push({ code: 'tripwire', detail: id, level: 'high' });
  const sensitive = signals.files.filter((file) => {
    const path = normalizeRelative(file);
    return path !== null && SENSITIVE_PATHS.some((glob) => matchesGlob(glob, path));
  });
  for (const path of sensitive.slice(0, 3)) reasons.push({ code: 'sensitive_path', detail: path, level: 'high' });
  const files = signals.files.length;
  if (files >= SIZE.manyFiles) reasons.push({ code: 'many_files', detail: String(files), level: 'high' });
  else if (files >= SIZE.someFiles) reasons.push({ code: 'some_files', detail: String(files), level: 'medium' });
  const lines = signals.linesChanged;
  if (lines !== null && lines >= SIZE.largeLines)
    reasons.push({ code: 'large_change', detail: String(lines), level: 'high' });
  else if (lines !== null && lines > SIZE.smallLines)
    reasons.push({ code: 'large_change', detail: String(lines), level: 'medium' });
  if (signals.earlierFailures > 0)
    reasons.push({
      code: 'earlier_failures',
      detail: String(signals.earlierFailures),
      level: signals.earlierFailures > 1 ? 'high' : 'medium',
    });
  for (const action of signals.riskyActions) reasons.push({ code: 'risky_action', detail: action, level: 'high' });
  const level = reasons.reduce<RiskLevel>((acc, reason) => maxRisk(acc, reason.level), 'low');
  if (reasons.length === 0)
    reasons.push({ code: 'small_change', detail: `${String(files)}:${String(lines ?? 0)}`, level: 'low' });
  return { level, reasons };
}
