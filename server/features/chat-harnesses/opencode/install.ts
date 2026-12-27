/**
 * OpenCode on this machine: `opencode --version` (`OPENCODE_BINARY`), with nothing of the host's credentials in its
 * environment (../../engines/claude-code.ts `probeVersion`), asked once and kept for a minute (a missing binary is asked
 * again every time, so installing it shows at once).
 */
import { tmpdir } from 'node:os';
import type { ChatHarnessInstall } from '../../../../src/api/contract/index.ts';
import type { AppServices } from '../../../core/module.ts';
import { probeVersion } from '../../engines/claude-code.ts';

const PROBE_MS = 15_000;
const KEEP_MS = 60_000;
const probes = new WeakMap<AppServices, { readonly at: number; readonly answer: Promise<ChatHarnessInstall> }>();

async function probe(services: AppServices): Promise<ChatHarnessInstall> {
  const found = await probeVersion(
    { binary: services.config.OPENCODE_BINARY },
    tmpdir(),
    AbortSignal.timeout(PROBE_MS),
  ).catch(() => null);
  return { installed: found !== null, version: found?.version ?? null };
}

export async function openCodeInstall(services: AppServices): Promise<ChatHarnessInstall> {
  const known = probes.get(services);
  const now = Date.now();
  if (known !== undefined && now - known.at < KEEP_MS) {
    const answer = await known.answer;
    if (answer.installed) return answer;
  }
  const answer = probe(services);
  probes.set(services, { at: now, answer });
  return answer;
}
