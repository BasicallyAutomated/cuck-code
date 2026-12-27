/**
 * verify-machines: screenshots from a worker (A3.23), end to end — the real server and Postgres, a paired worker (in
 * process with a stand-in display, or with CC_REMOTE_WORKER=$RIG_SCRATCH the real command line on the disposable VM
 * over a real Xvfb), and the agent runtime running `screenshot_page` with `screen: true` in a scripted turn. The
 * picture reaches the model as an image block through the session's lease (protocol 1.3 `screen.capture`); a session
 * with no lease is refused and nothing is captured; every capture is in the lease's tool audit.
 * Both dialects (L.8).
 */
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CODE_PROFILE, createRuntime } from '@cuckcode/agent-runtime';
import { done } from '@cuckcode/agent-runtime/testing';
import { createScreenshotTools } from '@cuckcode/agent-runtime/tools';
import { fakeDisplay, pngPixels, xwdDump } from '../../../packages/tool-host/conformance/screen-fixture.ts';
import type { WorkerSide } from '../../../packages/tool-host/src/wire/worker.ts';
import { rig, type Rig } from '../../../tests/node/agent-runtime/tools/harness.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { enableForOwner, ownerOf, pairedWorker as pair, REMOTE } from './fixture.ts';
import { toolAudit } from './leases.ts';
import { machineScreenOf, machinesOf } from './module.ts';
import { remoteTarget, remoteWorker, type RemoteWorker } from './remote-worker.ts';
import type { MachinesTables } from './repo.ts';
import type { MachinesService } from './service.ts';

const target = remoteTarget();
/** On the VM: the X server the remote worker sees, filled with one red window (`xlogo`, red on red). */
const XVFB = 'DISPLAY=:99';
const RED = [255, 0, 0];

const suite =
  process.platform === 'win32'
    ? (name: string, fn: () => void) => describe.skip(name, fn)
    : (name: string, fn: () => void) => describe(name, fn);
suite(`verify-machines: screenshots from a worker`, () => {
  let t: TestServer;
  let hub: string;
  let root: string;
  let machines: MachinesService;
  const sides: WorkerSide[] = [];
  const remotes: RemoteWorker[] = [];
  const rigs: Rig[] = [];
  const temps: string[] = [];

  /** A worker sharing its screen, an owner, and a lease bound to `sessionId`. */
  async function leased(owner: { readonly userId: string }, sessionId: string) {
    const actor = { userId: owner.userId, serverAdmin: false };
    let machineId: string;
    let workRoot: string;
    if (target === null) {
      const display = await fakeDisplay(xwdDump(64, 40, (x) => (x < 32 ? RED : [0, 0, 255])));
      temps.push(display.dir);
      ({ machineId } = await pair(
        { t, hub, root, machines, sides },
        owner.userId,
        REMOTE,
        null,
        undefined,
        undefined,
        display.env,
      ));
      workRoot = path.join(root, randomUUID());
      await mkdir(workRoot, { recursive: true });
    } else {
      const port = (t.built.app.server.address() as AddressInfo).port;
      const remote = await remoteWorker(target, t, machines, owner.userId, port, { allowScreen: true, env: XVFB });
      remotes.push(remote);
      remote.sh(
        'command -v Xvfb >/dev/null || (sudo -n apt-get -qq update && sudo -n DEBIAN_FRONTEND=noninteractive apt-get -qq install -y xvfb x11-apps x11-xserver-utils >/dev/null); ' +
          "pgrep -f '[X]vfb :99' >/dev/null || (setsid -f Xvfb :99 -screen 0 1280x800x24 >/dev/null 2>&1 < /dev/null; sleep 2); (pgrep -x xlogo >/dev/null || (DISPLAY=:99 setsid -f xlogo -bg red -fg red -geometry 1280x800+0+0 </dev/null >/dev/null 2>&1; sleep 1))",
      );
      ({ machineId } = remote);
      workRoot = remote.root;
    }
    await enableForOwner(machines, machineId, actor);
    const host = await machines.startLease(actor, {
      machineId,
      level: 'direct',
      purpose: 'screen',
      root: workRoot,
      mode: 'acceptEdits',
      sessionId,
      onPermission: () => Promise.resolve('allow_once'),
    });
    return host;
  }

  /** One scripted turn: the model calls screenshot_page with `screen: true`; answers what the model got back. */
  async function turn(userId: string, sessionFor: (sessionId: string) => Promise<unknown>) {
    const port = machineScreenOf(t.built.services, userId);
    if (port === undefined) throw new Error('the machines module is not ready');
    const tools = createScreenshotTools({ isSandboxHost: () => false, workerScreen: port, appFolder: '.acmecode' });
    const r = await rig({
      runtime: { extraToolSets: [tools] },
      replies: [
        [{ type: 'tool_use', id: 's1', name: 'screenshot_page', input: { screen: true } }, done('tool_use')],
        [done('end_turn')],
      ],
    });
    rigs.push(r);
    const runtime = createRuntime(
      r.ports,
      { ...CODE_PROFILE, maxStepsPerTurn: 6, toolFolders: [...CODE_PROFILE.toolFolders, 'screenshots'] },
      { jsonSchemaOf: () => ({}), extraToolSets: [tools] },
    );
    const s = await runtime.createSession({
      projectId: 'p1',
      title: 't',
      mode: 'bypass',
      ceiling: { max: 'bypass', reason: 'keys' },
    });
    await sessionFor(s.id);
    await runtime.runTurn(s.id, 'look at the game', r.io, new AbortController().signal);
    return r.model.requests[1]?.messages.at(-1)?.content ?? [];
  }

  beforeAll(async () => {
    t = await testServer();
    await t.built.app.listen({ port: 0, host: '127.0.0.1' });
    hub = `http://127.0.0.1:${String((t.built.app.server.address() as AddressInfo).port)}`;
    root = await realpath(await mkdtemp(path.join(tmpdir(), 'cc-screen-')));
    const service = machinesOf(t.built.services);
    if (service === undefined) throw new Error('the machines module is not ready');
    machines = service;
  }, 400_000);
  afterAll(async () => {
    for (const remote of remotes) remote.stop();
    for (const side of sides) await side.close();
    await Promise.all(rigs.map((r) => r.cleanup()));
    await t.close();
    await rm(root, { recursive: true, force: true });
    for (const dir of temps) await rm(dir, { recursive: true, force: true });
  });

  it('screenshot_page on a worker returns the worker’s screen as an image block through the lease', async () => {
    const owner = { userId: await ownerOf(t, 'screen@example.com') };
    let leaseId = '';
    const content = await turn(owner.userId, async (sessionId) => {
      leaseId = (await leased(owner, sessionId)).lease.id;
    });
    expect(content[0]).toMatchObject({ type: 'tool_result', isError: false });
    const text = (content[0] as { content: string }).content;
    const image = content[1] as { type: string; mediaType: string; data: string };
    expect(image).toMatchObject({ type: 'image', mediaType: 'image/png' });
    expect(text).not.toContain(image.data); // the picture is an image block, never base64 in the text
    const pixels = pngPixels(Buffer.from(image.data, 'base64'));
    if (pixels === null) throw new Error('not the PNG the worker writes');
    expect(JSON.parse(text)).toMatchObject({ screen: true, width: pixels.width, height: pixels.height });
    if (target === null) {
      expect([pixels.width, pixels.height]).toEqual([64, 40]);
      expect(pixels.at(0, 0)).toEqual(RED);
      expect(pixels.at(63, 39)).toEqual([0, 0, 255]);
    } else {
      expect([pixels.width, pixels.height]).toEqual([1280, 800]); // Xvfb's screen, under the 1600 px edge
      expect(pixels.at(640, 400)).toEqual(RED); // the red window on it
    }
    const audit = await toolAudit(t.built.services.db.$extendTables<MachinesTables>(), leaseId);
    expect(audit.map((row) => [row.tool, row.ok])).toEqual([['screen.capture', true]]);
  }, 300_000);

  it('is refused without a lease: no lease on the session, nothing is captured', async () => {
    const owner = { userId: await ownerOf(t, 'no-lease@example.com') };
    // Local mode has one person: the lease the test above held for its session ends first (a session id can repeat).
    await machines.killSwitch({ userId: owner.userId, serverAdmin: false });
    let leaseId = '';
    // A lease exists on the worker, but for ANOTHER session: this one holds none.
    const content = await turn(owner.userId, async () => {
      leaseId = (await leased(owner, 'some-other-session')).lease.id;
    });
    expect(content[0]).toMatchObject({ type: 'tool_result', isError: true });
    expect((content[0] as { content: string }).content).toMatch(/holds no lease on a connected worker/);
    expect(content.some((block) => (block as { type: string }).type === 'image')).toBe(false);
    expect(await toolAudit(t.built.services.db.$extendTables<MachinesTables>(), leaseId)).toEqual([]);
  }, 300_000);
});
