/**
 * Test fixture for the machines verify (./machines.test.ts, ./panel.test.ts): pairs a real `cuck worker` identity with
 * a pairing code and connects it as a live worker (device key, handshake, journal-backed WorkerSide, the Node host
 * confined to `root`). Test-only: nothing in the server imports it.
 */
import { FIXTURE_FOLDER } from '../../../tests/fixtures/brands/project-folder.ts';
import { connectUrl, dial } from '../../../packages/cli/src/worker/connection.ts';
import { hostFactory } from '../../../packages/cli/src/worker/command.ts';
import { newIdentity, type Identity } from '../../../packages/cli/src/worker/identity.ts';
import { selfReport } from '../../../packages/cli/src/worker/report.ts';
import { laneHandler } from '../../../packages/cli/src/worker/lanes.ts';
import { screenHandler } from '../../../packages/cli/src/worker/screen.ts';
import { terminalHandler } from '../../../packages/cli/src/worker/terminals.ts';
import { TTY_FRAMES } from '../../../packages/tool-host/src/protocol/worker-frames.ts';
import { transferHandler } from '../../../packages/cli/src/worker/sync.ts';
import type { EnforcementFacts } from '../../../packages/tool-host/src/node/enforce/index.ts';
import { memoryJournal, WorkerSide } from '../../../packages/tool-host/src/wire/worker.ts';
import type { WorkerSelfReport } from '../../../packages/tool-host/src/wire/worker-auth.ts';
import type { WorkerSandboxes } from '../../../runner/src/worker-mode/index.ts';
import type { TestServer } from '../../test/harness.ts';
import { createPairingCode } from './pairing.ts';
import type { MachinesTables } from './repo.ts';
import type { MachinesService } from './service.ts';

/** A machine's owner: the app's one person (L.11: nobody signs up; `_email` names nobody). */
export function ownerOf(t: TestServer, _email: string): Promise<string> {
  return Promise.resolve(t.local.userId);
}

/**
 * Lets a machine's owner use it to the full: its ceiling at Full (L.8: pairing already turned it on, at Sandbox).
 */
export async function enableForOwner(
  machines: MachinesService,
  machineId: string,
  actor: { readonly userId: string; readonly serverAdmin: boolean },
): Promise<void> {
  await machines.setCeiling(machineId, actor, 'full');
}

/** A fingerprint that is not the hub's own host. */
export const REMOTE = 'f'.repeat(64);

export async function until(condition: () => boolean | Promise<boolean>, what: string, ms = 5000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!(await condition())) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

export const workerReport = (fingerprint = REMOTE): WorkerSelfReport => ({
  ...selfReport({ tools: ['fs.read'], frames: ['lane.clone', 'lane.push', 'screen.capture', ...TTY_FRAMES] }),
  fingerprint,
});

export interface Fixture {
  readonly t: TestServer;
  readonly hub: string;
  readonly root: string;
  readonly machines: MachinesService;
  /** Live worker sides to close after the suite. */
  readonly sides: WorkerSide[];
}

/** Pairs a new worker for `ownerId` and connects it as a live worker; answers its id and identity. */
export async function pairedWorker(
  fixture: Fixture,
  ownerId: string,
  fingerprint = REMOTE,
  sandboxes: WorkerSandboxes | null = null,
  fetchImpl?: typeof fetch,
  facts?: EnforcementFacts,
  /** What the worker's screenshots see (A3.23: a stand-in display); absent: this process's environment. */
  screenEnv?: Readonly<Record<string, string | undefined>>,
): Promise<{ machineId: string; identity: Identity; readonly socketClosed: () => boolean }> {
  const { t, hub, root, machines, sides } = fixture;
  const db = t.built.services.db.$extendTables<MachinesTables>();
  const { code } = await createPairingCode(db, ownerId, t.now());
  const identity = await newIdentity(hub);
  const report = { ...workerReport(fingerprint), sandboxes: sandboxes !== null };
  const paired = await dial({ url: connectUrl(hub), identity, report, pairingCode: code });
  paired.socket.close();
  const stored = { ...identity.stored, machineId: paired.machineId };
  const live: Identity = { stored, sign: (payload) => identity.sign(payload) };
  const transfers = {
    roots: [root],
    hubUrl: hub,
    env: process.env,
    sandboxes,
    dataFolder: FIXTURE_FOLDER,
    retryMs: 10,
    ...(fetchImpl === undefined ? {} : { fetch: fetchImpl }),
  };
  const side = await WorkerSide.start({
    journal: memoryJournal(),
    createHost: hostFactory([root], false, process.env, sandboxes, facts),
    onTransfer: transferHandler(transfers),
    onLane: laneHandler(transfers),
    onScreen: screenHandler({ allow: true, env: screenEnv ?? process.env }),
    // Terminals (A3.6): the CLI's own handler (a Direct session's shell, a Sandbox one's through the runner).
    onTerminal: terminalHandler(sandboxes, process.env, facts),
  });
  sides.push(side);
  const { socket } = await dial({ url: connectUrl(hub), identity: live, report });
  let closed = false;
  socket.onClose(() => {
    closed = true;
  });
  side.attach(socket);
  await until(() => machines.isConnected(paired.machineId), 'the worker to connect');
  // The worker's own end: whether the hub really closed the socket (not only forgot it).
  return { machineId: paired.machineId, identity: live, socketClosed: () => closed };
}
