/**
 * The safety policy (A4b.8): what each kind of finding does. The default blocks critical and high advisories and
 * strong or network copyleft, warns on moderate advisories, weak copyleft, unknown licences and secrets, and says
 * nothing about permissive licences. An organisation's managers may change theirs; a personal or server-wide project
 * runs the default. A project may set its own action for any licence class in its settings (`withProjectLicences`),
 * over its organisation's or the default; a class it leaves out follows them.
 *
 * Secrets: a COMMIT is refused whatever this says (the git service's own scan, A2.20). This action is for imports and
 * manual scans, where the secret is already in the person's own files (an imported `.env` is theirs, and the import's
 * inventory reads its names): the default warns, so it is recorded and seen, and a manager may make it block.
 */
import type {
  AdvisorySeverity,
  CodeProjectLicences,
  LicenceClass,
  ScanAction,
  SafetyPolicy,
} from '../../../src/api/contract/index.ts';

export const DEFAULT_POLICY: SafetyPolicy = {
  secrets: 'warn',
  advisoryBlockAt: 'high',
  advisoryWarnAt: 'moderate',
  licences: {
    permissive: 'off',
    'weak-copyleft': 'warn',
    'strong-copyleft': 'block',
    'network-copyleft': 'block',
    unknown: 'warn',
  },
};

const SEVERITY_RANK: Readonly<Record<AdvisorySeverity, number>> = { low: 0, moderate: 1, high: 2, critical: 3 };

/** What an advisory of `severity` does under `policy`. */
export function advisoryAction(policy: SafetyPolicy, severity: AdvisorySeverity): ScanAction {
  if (policy.advisoryBlockAt !== null && SEVERITY_RANK[severity] >= SEVERITY_RANK[policy.advisoryBlockAt])
    return 'block';
  if (policy.advisoryWarnAt !== null && SEVERITY_RANK[severity] >= SEVERITY_RANK[policy.advisoryWarnAt]) return 'warn';
  return 'off';
}

export const licenceAction = (policy: SafetyPolicy, licenceClass: LicenceClass): ScanAction =>
  policy.licences[licenceClass];

/** A stored policy over the default, field by field (a row written before a field existed keeps the default). */
export function policyFrom(stored: unknown): SafetyPolicy {
  if (stored === null || typeof stored !== 'object') return DEFAULT_POLICY;
  const value = stored as Partial<SafetyPolicy>;
  return {
    secrets: value.secrets ?? DEFAULT_POLICY.secrets,
    advisoryBlockAt: value.advisoryBlockAt === undefined ? DEFAULT_POLICY.advisoryBlockAt : value.advisoryBlockAt,
    advisoryWarnAt: value.advisoryWarnAt === undefined ? DEFAULT_POLICY.advisoryWarnAt : value.advisoryWarnAt,
    licences: { ...DEFAULT_POLICY.licences, ...(value.licences ?? {}) },
  };
}

/**
 * The policy a project's scans run under (2026-11-30: the licence check is set project by project): its
 * organisation's (or the default), with each licence class the project's own settings name taking the project's
 * action. Everything else (secrets, advisories) stays the organisation's.
 */
export function withProjectLicences(policy: SafetyPolicy, own: CodeProjectLicences): SafetyPolicy {
  return Object.keys(own).length === 0 ? policy : { ...policy, licences: { ...policy.licences, ...own } };
}
