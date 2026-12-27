/** Shared by the screenshot tests: a PNG header of any size, and a sandbox-shaped tool host over a real Node host. */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { inProcessToolHost } from '@cuckcode/agent-runtime';
import type { ToolHostPort } from '@cuckcode/agent-runtime/ports';
import { afterEach } from 'vitest';
import { createScreenshotTools } from '@cuckcode/agent-runtime/tools';
import type { AgentToolContext, AnyAgentTool } from '@cuckcode/agent-runtime/tools';
import { rig, type Rig } from '../harness.ts';

/** A PNG whose IHDR says width x height (the host reads only the header to report a size). */
export function pngOf(width: number, height: number): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const chunk = (type: string, body: Buffer): Buffer => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(body.length);
    return Buffer.concat([length, Buffer.from(type), body, Buffer.alloc(4)]);
  };
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', Buffer.from('fake')),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

export interface RunRecord {
  readonly command: string;
  readonly request: {
    readonly target: { readonly kind: string; readonly value: string };
    readonly out: string;
    readonly width: number;
    readonly height: number;
    readonly mobile: boolean;
    readonly fullPage: boolean;
  };
}

/** A host that announces itself as `name` and answers `cmd.run` as the helper would: it writes a PNG of the asked size. */
export function fakeBrowserHost(rig: Rig, name: string, runs: RunRecord[]): ToolHostPort {
  const real = inProcessToolHost(rig.host);
  return {
    hello: async () => ({ ...(await real.hello()), host: { name, version: '1', platform: 'linux' } }),
    call: async (c, o) => {
      if (c.tool !== 'cmd.run') return real.call(c, o);
      const input = c.input as { command: string; stdin?: string };
      if (!input.command.includes('screenshot_page.mjs')) return real.call(c, o);
      const request = JSON.parse(input.stdin ?? '{}') as RunRecord['request'];
      runs.push({ command: input.command, request });
      const full = request.fullPage ? request.height * 3 : request.height;
      await mkdir(path.dirname(path.join(rig.root, request.out)), { recursive: true });
      await writeFile(path.join(rig.root, request.out), pngOf(request.width, full));
      return {
        ok: true,
        output: {
          exitCode: 0,
          signal: null,
          termination: 'exit',
          stdout: JSON.stringify({ path: request.out }),
          stderr: '',
          truncated: false,
          durationMs: 1,
        },
      };
    },
    setMode: (m) => real.setMode(m),
    onPermissionRequest: (h) => real.onPermissionRequest(h),
  };
}

const live: Rig[] = [];
afterEach(async () => {
  await Promise.all(live.splice(0).map((r) => r.cleanup()));
});

export type MakeTools = typeof createScreenshotTools;

/** A rig whose session tool host is `hostName`, and a way to run `screenshot_page` against it. */
export async function screenshotRig(make: MakeTools, hostName = 'sandbox') {
  const tools = make({ isSandboxHost: (host) => host.name === 'sandbox', appFolder: '.acmecode' });
  const r = await rig({ runtime: { extraToolSets: [tools] } });
  live.push(r);
  const runs: RunRecord[] = [];
  const ports = { ...r.ports, toolHost: fakeBrowserHost(r, hostName, runs) };
  const s = await r.session();
  const tool = r.runtime.catalogue.get('screenshot_page') as AnyAgentTool;
  const context: AgentToolContext = {
    session: s,
    ports,
    ledger: s.ledger,
    signal: new AbortController().signal,
    emitPart: () => undefined,
  };
  return {
    r,
    runs,
    run: async (args: unknown) => {
      const checked = await tool.input['~standard'].validate(args);
      if (checked.issues !== undefined)
        return {
          ok: false as const,
          reason: 'invalid' as const,
          message: checked.issues.map((i) => i.message).join('; '),
        };
      return tool.execute(context, checked.value);
    },
  };
}

export const REFUSED_URLS = [
  'https://example.com/',
  'http://localhost.evil.com/',
  'http://127.0.0.1.evil.com/',
  'http://127.0.0.1@evil.com/',
  'http://10.0.0.5:3000/',
  'http://172.16.0.1/',
  'http://169.254.169.254/latest/meta-data/',
  'http://[::ffff:8.8.8.8]/',
  'ftp://localhost/x',
  'file:///etc/passwd',
  'http://user:pw@localhost:3000/',
  'not a url',
];
export const REFUSED_PATHS = ['../secret.html', 'a/../../b.html', '/etc/passwd', 'C:\\x.html', '..\\x.html'];
