/**
 * The dependency watch (A5.12), one automation per project: read the lockfile, ask the advisory feed about what it
 * resolved and the release feed about newer versions, and open an UPGRADE BRANCH for the changes. The branch is
 * offered to people only when it passes the project's definition of done (`closeTask`, the verifier's gate, called
 * directly); one that fails is held back with the reason, never offered. A set of changes already offered or held is
 * not opened again. Advisory fixes come first; a plain new release rides along only within the same major version.
 */
import { closeTask, type DoneTask, type DoneVerifier } from '../../../packages/agent-runtime/src/verifier/index.ts';
import { fixedVersion, type AdvisoryFeed, type ReleaseFeed } from './feeds.ts';
import { parseLockfile, type LockedPackage } from './lockfile.ts';
import { compareVersions, sameMajor } from './versions.ts';

export interface UpgradeChange {
  readonly name: string;
  readonly from: string;
  readonly to: string;
  readonly reason: 'advisory' | 'release';
  readonly advisories: readonly string[];
}

/** What a host gives to make the branch: it edits the lockfile and manifest on a new branch and answers the task. */
export interface UpgradeBranchPort {
  open(plan: {
    readonly projectId: string;
    readonly changes: readonly UpgradeChange[];
  }): Promise<{ readonly branch: string; readonly task: DoneTask }>;
}

export interface Offer {
  readonly projectId: string;
  readonly branch: string;
  readonly changes: readonly UpgradeChange[];
  readonly definitionVersion: number | null;
}

export interface WatchDeps {
  readonly lockfile: (projectId: string) => Promise<{ readonly path: string; readonly text: string } | null>;
  readonly advisories: AdvisoryFeed;
  readonly releases: ReleaseFeed;
  readonly branches: UpgradeBranchPort;
  readonly verifier: DoneVerifier;
  /** Where a passing branch is offered (a notification and a card for the person). */
  readonly offer: (offer: Offer) => Promise<void>;
  /** Plans already offered or held, by key, so the same set is not opened twice. */
  readonly seen: Set<string>;
  readonly signal: AbortSignal;
  /** Test seam: the verifier swaps in a broken gate. Never set by the app. */
  readonly decide?: { readonly gate?: typeof closeTask };
}

export interface WatchResult {
  readonly planned: readonly UpgradeChange[];
  readonly offered: readonly Offer[];
  readonly held: readonly { readonly branch: string; readonly message: string }[];
}

const EMPTY: WatchResult = { planned: [], offered: [], held: [] };

/** The changes to make: every advisory's fix (the highest one per package), then newer same-major releases. */
export async function planChanges(
  deps: Pick<WatchDeps, 'advisories' | 'releases' | 'signal'>,
  packages: readonly LockedPackage[],
): Promise<readonly UpgradeChange[]> {
  const found = await deps.advisories.query(packages, deps.signal);
  const changes = new Map<string, UpgradeChange>();
  for (const pkg of packages) {
    const vulns = found.get(`${pkg.name}@${pkg.version}`) ?? [];
    let to: string | null = null;
    const ids: string[] = [];
    for (const vuln of vulns) {
      const fix = fixedVersion(vuln, pkg.name, pkg.version);
      if (fix === null) continue;
      ids.push(vuln.id);
      if (to === null || compareVersions(fix, to) > 0) to = fix;
    }
    if (to !== null)
      changes.set(pkg.name, { name: pkg.name, from: pkg.version, to, reason: 'advisory', advisories: ids });
  }
  for (const pkg of packages) {
    if (changes.has(pkg.name)) continue;
    const latest = await deps.releases.latest(pkg.name, deps.signal);
    if (latest !== null && sameMajor(latest, pkg.version) && compareVersions(latest, pkg.version) > 0) {
      changes.set(pkg.name, { name: pkg.name, from: pkg.version, to: latest, reason: 'release', advisories: [] });
    }
  }
  return [...changes.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export const planKey = (projectId: string, changes: readonly UpgradeChange[]): string =>
  `${projectId}:${changes.map((c) => `${c.name}@${c.to}`).join(',')}`;

export async function runWatch(deps: WatchDeps, projectId: string): Promise<WatchResult> {
  const lock = await deps.lockfile(projectId);
  if (lock === null) return EMPTY;
  const planned = await planChanges(deps, parseLockfile(lock.path, lock.text));
  if (planned.length === 0) return EMPTY;
  const key = planKey(projectId, planned);
  if (deps.seen.has(key)) return { ...EMPTY, planned };
  deps.seen.add(key);
  const { branch, task } = await deps.branches.open({ projectId, changes: planned });
  const outcome = await (deps.decide?.gate ?? closeTask)(deps.verifier, task, deps.signal);
  if (outcome.state === 'done') {
    const offer: Offer = {
      projectId,
      branch,
      changes: planned,
      definitionVersion: outcome.verdict.report.definitionVersion,
    };
    await deps.offer(offer);
    return { planned, offered: [offer], held: [] };
  }
  return { planned, offered: [], held: [{ branch, message: outcome.message }] };
}
