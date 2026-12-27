/**
 * Presets and switches (A2b.16): Full, Balanced (the default) and Conservative, settable per project, session and
 * workflow. Each level may also set single switches; the most specific level that says something wins, switch by
 * switch: workflow over session over project over the preset's own value. Pure.
 *
 * A switch is `on` (always run), `off` (never run, unless a proof or a risky action requires it) or `auto` (the check
 * planner decides by the task's risk, ./planner.ts).
 */
import { CHECK_KINDS, type CheckKind } from './kinds.ts';

export const CHECK_PRESETS = ['full', 'balanced', 'conservative'] as const;
export type CheckPreset = (typeof CHECK_PRESETS)[number];
export const DEFAULT_PRESET: CheckPreset = 'balanced';

export const CHECK_SWITCHES = ['on', 'off', 'auto'] as const;
export type CheckSwitch = (typeof CHECK_SWITCHES)[number];

export type CheckSwitches = Readonly<Record<CheckKind, CheckSwitch>>;

export const PRESET_SWITCHES = {
  full: {
    reviewer: 'on',
    verifierDepth: 'on',
    mutation: 'on',
    ladderReview: 'on',
    planCritic: 'on',
    research: 'on',
    supervisor: 'on',
  },
  balanced: {
    reviewer: 'on',
    verifierDepth: 'auto',
    mutation: 'auto',
    ladderReview: 'auto',
    planCritic: 'on',
    research: 'auto',
    supervisor: 'on',
  },
  conservative: {
    reviewer: 'auto',
    verifierDepth: 'off',
    mutation: 'off',
    ladderReview: 'off',
    planCritic: 'auto',
    research: 'off',
    supervisor: 'auto',
  },
} as const satisfies Readonly<Record<CheckPreset, CheckSwitches>>;

export const CHECK_SCOPES = ['project', 'session', 'workflow'] as const;
export type CheckScope = (typeof CHECK_SCOPES)[number];

/** What one level says: a preset, or nothing; and any single switches it sets. */
export interface CheckBudgetLevel {
  readonly preset: CheckPreset | null;
  readonly switches: Partial<Readonly<Record<CheckKind, CheckSwitch>>>;
}

export interface CheckBudgetLevels {
  readonly project: CheckBudgetLevel | null;
  readonly session: CheckBudgetLevel | null;
  readonly workflow: CheckBudgetLevel | null;
}

/** Where a resolved value came from: a level, or the default. */
export type CheckSource = CheckScope | 'default';

export interface ResolvedCheckBudget {
  readonly preset: CheckPreset;
  readonly presetFrom: CheckSource;
  readonly switches: CheckSwitches;
  /** Per switch: the level that set it (`preset` when it is the chosen preset's own value). */
  readonly from: Readonly<Record<CheckKind, CheckSource | 'preset'>>;
}

/** From the most specific level to the least. */
const ORDER: readonly CheckScope[] = ['workflow', 'session', 'project'];

export function resolveCheckBudget(levels: CheckBudgetLevels): ResolvedCheckBudget {
  let preset: CheckPreset = DEFAULT_PRESET;
  let presetFrom: CheckSource = 'default';
  for (const scope of ORDER) {
    const chosen = levels[scope]?.preset ?? null;
    if (chosen !== null) {
      preset = chosen;
      presetFrom = scope;
      break;
    }
  }
  const switches = {} as Record<CheckKind, CheckSwitch>;
  const from = {} as Record<CheckKind, CheckSource | 'preset'>;
  for (const kind of CHECK_KINDS) {
    let value: CheckSwitch = PRESET_SWITCHES[preset][kind];
    let source: CheckSource | 'preset' = 'preset';
    for (const scope of ORDER) {
      const level = levels[scope];
      // A switch set at a level LESS specific than the chosen preset's level does not override that preset.
      if (presetFrom !== 'default' && ORDER.indexOf(scope) > ORDER.indexOf(presetFrom)) break;
      const set = level?.switches[kind];
      if (set !== undefined) {
        value = set;
        source = scope;
        break;
      }
    }
    switches[kind] = value;
    from[kind] = source;
  }
  return { preset, presetFrom, switches, from };
}
