/**
 * Reading a run's artifacts back (./orchestrator.ts calls it in the teardown, after the processes are killed and
 * before the hosts close): each named file of each role, at most 256 KiB of text each, within 30 s for the whole run.
 * A file that cannot be read is listed with why, never dropped.
 */
import { addEvent, type RoleRecord, type RunRecord } from './record.ts';

const ARTIFACT_LIMIT = 256 * 1024;
const COLLECT_MS = 30_000;

export async function collectArtifacts(run: RunRecord, roles: readonly RoleRecord[], now: () => number): Promise<void> {
  const signal = AbortSignal.timeout(COLLECT_MS);
  for (const role of roles) {
    for (const path of role.spec.artifacts) {
      const base = { id: `${role.spec.name}:${path}`, role: role.spec.name, path };
      if (role.host === null) {
        run.artifacts.push({
          ...base,
          sizeBytes: null,
          reason: 'The role never started.',
          content: null,
          truncated: false,
        });
        continue;
      }
      const read = await role.host.readFile(path, signal).catch((error: unknown) => ({
        ok: false as const,
        reason: error instanceof Error ? error.message : 'unreadable',
      }));
      run.artifacts.push(
        read.ok
          ? {
              ...base,
              sizeBytes: read.sizeBytes,
              reason: null,
              content: read.content.slice(0, ARTIFACT_LIMIT),
              truncated: read.truncated || read.content.length > ARTIFACT_LIMIT,
            }
          : { ...base, sizeBytes: null, reason: read.reason, content: null, truncated: false },
      );
    }
  }
  const got = run.artifacts.filter((artifact) => artifact.sizeBytes !== null).length;
  addEvent(run, now(), 'collected', null, `Artifacts: ${String(got)} of ${String(run.artifacts.length)} read back.`);
}
