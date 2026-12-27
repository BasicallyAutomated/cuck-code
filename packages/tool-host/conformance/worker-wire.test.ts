/**
 * The conformance suite over the worker wire (protocol 1.2, A3.1): the Node host serving a session on a worker,
 * the hub driving it through `WorkerLink`, every v1 frame inside the `{ s, ... }` envelope over one worker socket,
 * with a second session open on the same connection the whole time. Every v1 case must pass unchanged.
 */
import { readFile, realpath, rm } from 'node:fs/promises';
import path from 'node:path';
import { CommandPolicy, DEFAULT_DENY_PATTERNS } from '../src/policy/commands.ts';
import { createNodeToolHost } from '../src/node/index.ts';
import { captureScreen } from '../src/node/screen.ts';
import { FRAMES_ADDED_IN_1_3 } from '../src/protocol/negotiate.ts';
import { memoryJournal, WorkerLink, WorkerSide, workerSocketPair } from '../src/wire/worker.ts';
import { materialize } from './factories.ts';
import { defineConformanceSuite, type HostFactory } from './suite.ts';

let sessionCounter = 0;

const workerFactory: HostFactory = async (fixture, settings) => {
  const { root, outside, base } = await materialize(fixture);
  const side = await WorkerSide.start({
    journal: memoryJournal(),
    createHost: (open) =>
      createNodeToolHost({
        root: open.root,
        env: { ...process.env, ...settings.hostEnv },
        tests: { command: settings.testCommand },
        permissions: {
          mode: open.permissionMode,
          allowBypass: settings.allowBypass ?? false,
          commands: new CommandPolicy({ allow: settings.allow ?? [], deny: DEFAULT_DENY_PATTERNS }),
        },
        ...(settings.protect === undefined ? {} : { protectedPaths: settings.protect }),
        ...(settings.limits === undefined ? {} : { limits: settings.limits }),
      }),
    // Protocol 1.3 (A3.23): the Node host's capture, on whatever display the case's environment names.
    onScreen: (order) =>
      captureScreen({
        env: { ...process.env, ...settings.hostEnv },
        ...(order.maxEdge === undefined ? {} : { maxEdge: order.maxEdge }),
      }),
  });
  const link = new WorkerLink();
  const first = workerSocketPair();
  const [hubEnd, workerEnd] = first;
  const peer = { protocol: '1.3', frames: [...FRAMES_ADDED_IN_1_3] };
  link.attach(hubEnd, peer);
  side.attach(workerEnd);
  let pair: ReturnType<typeof workerSocketPair> | null = null;
  sessionCounter += 1;
  const counter = sessionCounter;
  // A neighbour on the same connection, so the session under test always shares the socket.
  const neighbour = await link.openSession(`n${String(sessionCounter)}`, root, 'plan');
  const remote = await link.openSession(`s${String(sessionCounter)}`, root, settings.mode, {
    ...(settings.ask === undefined ? {} : { onPermission: settings.ask }),
  });
  const realRoot = await realpath(root);
  return {
    host: {
      hello: remote.hello,
      call: (call, context) => remote.call(call, context),
      subscribe: (listener) => remote.subscribe(listener),
    },
    rootAbsolute: realRoot,
    worker: {
      sever: () => {
        (pair ?? first).sever();
      },
      reattach: () => {
        pair = workerSocketPair();
        link.attach(pair[0], peer);
        side.attach(pair[1]);
      },
      frames: peer.frames,
      screen: (order) => link.screenCapture(`s${String(counter)}`, order),
    },
    readOutside: (name) => readFile(path.join(outside, name), 'utf8').catch(() => null),
    cleanup: async () => {
      remote.close();
      neighbour.close();
      await side.close();
      link.close();
      await rm(base, { recursive: true, force: true });
    },
  };
};

// On Windows the host's commands run in cmd.exe: the cases whose command is POSIX shell are skipped there by name
// (`posixShell: false`), the rest run. ./worker-transport.test.ts covers the worker channel's commands there.
defineConformanceSuite('node host over the worker wire', workerFactory, {
  inProcess: false,
  worker: true,
  posixShell: process.platform !== 'win32',
});
