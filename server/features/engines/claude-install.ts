/**
 * Claude Code on this machine (2026-11-20): the official, unmodified `claude` binary the sessions of a project
 * with a Claude account run (`CLAUDE_CODE_BINARY`: the serve image's pinned copy, docker/serve/Dockerfile, or the
 * `claude` on a person's own PATH). Probed once at start (its version is logged, or that it is missing) and again
 * whenever someone asks (`GET /v1/ai-claude-code`, Settings › Claude Code accounts): `claude --version` with nothing of
 * the host's credentials in its environment (./claude-code.ts `probeVersion`). Nothing else of the binary is read.
 */
import { tmpdir } from 'node:os';
import type { ClaudeCodeInstall } from '../../../src/api/contract/index.ts';
import type { AppServices } from '../../core/module.ts';
import { probeVersion } from './claude-code.ts';

const PROBE_MS = 20_000;
const probes = new WeakMap<AppServices, Promise<ClaudeCodeInstall>>();

async function probe(services: AppServices): Promise<ClaudeCodeInstall> {
  const found = await probeVersion(
    { binary: services.config.CLAUDE_CODE_BINARY },
    tmpdir(),
    AbortSignal.timeout(PROBE_MS),
  ).catch(() => null);
  return { installed: found !== null, version: found?.version ?? null, checkedAt: services.now().toISOString() };
}

/** The last answer (`fresh`: ask the binary again now; a missing binary is asked again every time). */
export function claudeCodeInstall(services: AppServices, fresh = false): Promise<ClaudeCodeInstall> {
  const known = probes.get(services);
  if (known !== undefined && !fresh) {
    return known.then((install) => (install.installed ? install : claudeCodeInstall(services, true)));
  }
  const next = probe(services);
  probes.set(services, next);
  return next;
}

/** The start-up probe: logs the version, or says plainly that sessions cannot use a Claude account here yet. */
export async function logClaudeCodeInstall(services: AppServices): Promise<void> {
  const install = await claudeCodeInstall(services, true);
  if (install.installed) services.log.info({ version: install.version }, 'engines: Claude Code found');
  else
    services.log.info(
      { binary: services.config.CLAUDE_CODE_BINARY },
      'engines: Claude Code is not installed here: sessions of a project with a Claude account cannot run yet',
    );
}
