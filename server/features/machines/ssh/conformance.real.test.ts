/**
 * The tool-host conformance suite (packages/tool-host/conformance/suite.ts) against the SSH machines' host: every case
 * the Node host passes, run with the host's backend on the far side of a REAL OpenSSH server (./testing/sshd.ts,
 * unprivileged, throwaway keys). The fixture is materialized in a temp folder on this computer, which is the
 * "machine" the host reaches over SSH; only the folder's path crosses, everything else goes through sshd.
 *
 * Skipped where this computer has no sshd or ssh-keygen. The cases the suite itself skips for every host keep their
 * reasons; nothing is skipped here for the SSH host.
 */
import { readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { afterAll, beforeAll } from 'vitest';
import { materialize } from '../../../../packages/tool-host/conformance/factories.ts';
import { defineConformanceSuite, type HostFactory } from '../../../../packages/tool-host/conformance/suite.ts';
import { CommandPolicy, DEFAULT_DENY_PATTERNS } from '../../../../packages/tool-host/src/policy/commands.ts';
import { parseHostKey } from '../../../../packages/tool-host/src/ssh/host-key.ts';
import { SshConnection } from './connection.ts';
import { createSshToolHost } from './host.ts';
import { sshdAvailable, startTestSshd, type TestSshd } from './testing/sshd.ts';

const READY = sshdAvailable() && process.platform !== 'win32';
let sshd: TestSshd | null = null;
let connection: SshConnection | null = null;

beforeAll(async () => {
  if (!READY) return;
  sshd = await startTestSshd();
  const hostKey = parseHostKey(await sshd.hostKeyLine());
  if (hostKey === null) throw new Error('the test sshd has no host key');
  connection = await SshConnection.connect({
    host: '127.0.0.1',
    port: sshd.port,
    username: sshd.user,
    hostKey,
    auth: { privateKey: sshd.clientKey },
  });
}, 60_000);

afterAll(async () => {
  connection?.close();
  await sshd?.stop();
});

const sshFactory: HostFactory = async (fixture, settings) => {
  const live = connection;
  if (live === null) throw new Error('no SSH connection');
  const { root, outside, base } = await materialize(fixture);
  const host = await createSshToolHost({
    connection: () => Promise.resolve(live),
    root,
    platform: 'linux',
    // The scrubbing base is what the suite puts in the "host's environment" (the product passes none).
    env: { PATH: process.env['PATH'], HOME: process.env['HOME'], ...settings.hostEnv },
    testCommand: settings.testCommand,
    permissions: {
      mode: settings.mode,
      allowBypass: settings.allowBypass ?? false,
      commands: new CommandPolicy({ allow: settings.allow ?? [], deny: DEFAULT_DENY_PATTERNS }),
      ...(settings.ask === undefined ? {} : { ask: (request) => settings.ask?.(request) ?? Promise.resolve('deny') }),
    },
    ...(settings.protect === undefined ? {} : { protectedPaths: settings.protect }),
    ...(settings.limits === undefined ? {} : { limits: settings.limits }),
  });
  return {
    host: {
      hello: host.hello(),
      call: (call, context) => host.call(call, context),
      subscribe: (listener) => host.subscribe(listener),
      audit: () => host.audit.entries(),
      setMode: (mode) => {
        host.permissions.setMode(mode);
      },
    },
    rootAbsolute: host.fs.root,
    readOutside: (name) => readFile(path.join(outside, name), 'utf8').catch(() => null),
    cleanup: async () => {
      await host.dispose();
      await rm(base, { recursive: true, force: true });
    },
  };
};

if (READY) defineConformanceSuite('ssh machine host over a real sshd', sshFactory);
