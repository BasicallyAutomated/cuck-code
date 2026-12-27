/**
 * What a worker says about itself when it connects (WorkerSelfReport, packages/tool-host/src/wire/worker-auth.ts).
 * The fingerprint is a one-way hash of the OS's machine id, computed exactly as the hub computes its own
 * (server/features/machines/pairing.ts), so the hub can tell when a worker runs on its own host.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import os from 'node:os';
import toolHostPackage from '../../../tool-host/package.json' with { type: 'json' };
import { formatVersion, TOOL_PROTOCOL_VERSION } from '../../../tool-host/src/protocol/version.ts';
import type { EnforcementReport } from '../../../tool-host/src/protocol/tools.ts';
import type { WorkerFrame13Type } from '../../../tool-host/src/protocol/worker-frames.ts';
import type { WorkerFrame15Type } from '../../../tool-host/src/protocol/worker-trees.ts';
import type { WorkerSelfReport } from '../../../tool-host/src/wire/worker-auth.ts';

const PLATFORMS: Readonly<Record<string, string>> = { linux: 'linux', darwin: 'macos', win32: 'windows' };

export function machineFingerprint(): string {
  let id = '';
  for (const file of ['/etc/machine-id', '/var/lib/dbus/machine-id']) {
    try {
      id = readFileSync(file, 'utf8').trim();
      if (id !== '') break;
    } catch {
      // Not on this OS.
    }
  }
  if (id === '') id = os.hostname();
  return createHash('sha256').update(`tool-host-machine:${id}`).digest('hex');
}

const hasGpu = (): boolean =>
  ['/usr/bin/nvidia-smi', '/usr/local/bin/nvidia-smi', 'C:\\Windows\\System32\\nvidia-smi.exe'].some((file) =>
    existsSync(file),
  );

export function selfReport(options: {
  readonly name?: string;
  readonly tools: readonly string[];
  /** The worker drives a runner (`--sandbox-config`), so it can place sandbox sessions (A3.6). */
  readonly sandboxes?: boolean;
  /** The 1.3 frames this worker serves (lanes; screenshots only when its person allows them). */
  readonly frames?: readonly (WorkerFrame13Type | WorkerFrame15Type)[];
  /** How firmly this machine holds a Direct lease to its request (A3.9): the probe's, or the Rust host's hello. */
  readonly enforcement?: EnforcementReport | null;
}): WorkerSelfReport {
  return {
    name: (options.name ?? os.hostname()).slice(0, 80) || 'worker',
    os: PLATFORMS[process.platform] ?? process.platform,
    arch: process.arch,
    toolHostVersion: toolHostPackage.version,
    protocol: formatVersion(TOOL_PROTOCOL_VERSION),
    tools: options.tools,
    sandboxes: options.sandboxes ?? false,
    gpu: hasGpu(),
    enforcement: options.enforcement ?? null,
    fingerprint: machineFingerprint(),
    ...(options.frames === undefined ? {} : { frames: options.frames }),
  };
}
