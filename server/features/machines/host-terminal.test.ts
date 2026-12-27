/**
 * "This machine"'s terminal (./host-terminal.ts, 2026-11-30), through the real local engine and its database:
 *
 *  §1 who: the person pressing it (their press key) opens it; the launch token alone, the hub's calls over the link,
 *     an MCP connection and anyone but the one person are refused;
 *  §2 what it is: a shell in the projects folder, with a shell's base environment and none of the app's secrets, and
 *     its opening and its end in the machine's event log (`hub`);
 *  §3 the route: `POST /v1/machines/hub/terminals` answers 403 without the press key and a terminal with it, which
 *     `DELETE` closes.
 */
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CodeTerminal } from '../../../src/api/contract/index.ts';
import { personPressHeaders } from '../../core/auth/person-press.ts';
import { LOCAL_SESSION_ID, type Principal } from '../../core/auth/principal.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { hubCallHeaders } from '../app-link/hub-calls.ts';
import { localPrincipal } from '../auth/local.ts';
import {
  HOST_MACHINE_ID,
  HOST_TERMINAL_ENDED,
  HOST_TERMINAL_OPENED,
  hostTerminalEnv,
  mayOpenHostTerminal,
  openHostTerminal,
} from './host-terminal.ts';
import type { MachinesDb } from './repo.ts';

const suite = process.platform === 'win32' ? describe.skip : describe;

suite('this machine’s terminal', () => {
  let t: TestServer;
  let folder: string;
  let person: Principal;
  const db = (): MachinesDb => t.handle.db as unknown as MachinesDb;

  beforeAll(async () => {
    t = await testServer();
    folder = await realpath(await mkdtemp(path.join(tmpdir(), 'cc-host-terminal-')));
    person = await localPrincipal(t.handle.db, t.now());
  });
  afterAll(async () => {
    await t.close();
    await rm(folder, { recursive: true, force: true });
  });

  it('§1 only the person pressing it themselves may open it', () => {
    expect(mayOpenHostTerminal(person, true)).toBe(true);
    // The launch token alone (the CLI, a session's own Bash, an open LAN page): no press key.
    expect(mayOpenHostTerminal(person, false)).toBe(false);
    // An MCP connection or a queued run: a session id of its own.
    expect(mayOpenHostTerminal({ ...person, sessionId: 'mcp-connection-1', reauthAt: new Date(0) }, true)).toBe(false);
    // The hub's own calls over the link carry the Bypass grant.
    const bypass = { permissions: new Set(['code.mode.auto', 'code.mode.bypass'] as const) };
    expect(mayOpenHostTerminal({ ...person, server: bypass }, true)).toBe(false);
    // Anyone but the one person.
    expect(mayOpenHostTerminal({ ...person, userId: '00000000-0000-4000-8000-00000000000f' }, true)).toBe(false);
    expect(person.sessionId).toBe(LOCAL_SESSION_ID);
  });

  it('§2 a shell in the projects folder, without the app’s secrets, in the event log', async () => {
    const env = hostTerminalEnv({
      PATH: process.env['PATH'],
      HOME: folder,
      SHELL: '/bin/sh',
      OPENAI_API_KEY: 'sk-never',
      SERVER_SECRET: 'never',
      CUCK_LAUNCH_TOKEN: 'never',
    });
    expect(Object.keys(env).sort()).toEqual(['HOME', 'PATH', 'SHELL', 'TERM']);

    let output = '';
    let exit: (code: number | null) => void = () => undefined;
    const exited = new Promise<number | null>((resolve) => {
      exit = resolve;
    });
    const opened = await openHostTerminal({
      db: db(),
      folder,
      principal: person,
      personPress: true,
      size: { cols: 100, rows: 30 },
      sink: {
        data: (chunk) => {
          output += chunk;
        },
        exit: (code) => {
          exit(code);
        },
      },
      env: { PATH: process.env['PATH'], HOME: folder, SHELL: '/bin/sh', OPENAI_API_KEY: 'sk-never-shown' },
    });
    await opened.input('echo "at:$(pwd) key:[${OPENAI_API_KEY:-none}]"; exit 3\n');
    expect(await exited).toBe(3);
    expect(output).toContain(`at:${folder} key:[none]`);
    expect(output).not.toContain('sk-never-shown');

    const events = await db()
      .selectFrom('machine_events')
      .select(['action', 'actor_id', 'details'])
      .where('machine_id', '=', HOST_MACHINE_ID)
      .orderBy('id')
      .execute();
    expect(events.map((event) => event.action)).toEqual([HOST_TERMINAL_OPENED, HOST_TERMINAL_ENDED]);
    expect(events.every((event) => event.actor_id === person.userId)).toBe(true);
    // The driver may hand the JSON column back parsed.
    const details = (value: unknown): unknown => (typeof value === 'string' ? JSON.parse(value) : value);
    expect(details(events[0]?.details)).toMatchObject({ folder, shell: '/bin/sh' });
    expect(details(events[1]?.details)).toEqual({ exitCode: 3 });
  });

  it('§3 the route: refused without the press key, opened and closed with it', async () => {
    const url = `/v1/machines/${HOST_MACHINE_ID}/terminals`;
    const body = { cols: 80, rows: 24 };
    const refused = await t.request('POST', url, { token: '', body });
    expect(refused.statusCode, refused.body).toBe(403);
    const hubCall = await t.request('POST', url, {
      token: '',
      body,
      headers: { ...personPressHeaders(), ...hubCallHeaders() },
    });
    expect(hubCall.statusCode, hubCall.body).toBe(403);

    const opened = await t.request('POST', url, { token: '', body, headers: personPressHeaders() });
    expect(opened.statusCode, opened.body).toBe(200);
    const terminal = opened.json<CodeTerminal>();
    expect(terminal.status).toBe('open');
    const closed = await t.request('DELETE', `${url}/${terminal.id}`, { token: '' });
    expect(closed.statusCode, closed.body).toBe(200);
  });
});
