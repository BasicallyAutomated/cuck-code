/**
 * The app's page inside AutoHUB for a test (accounts phase 4a): the test engine listening on loopback, the real page
 * door (../page-door.ts) with the real identity (../page-identity.ts) in front of it, a link row that speaks 2.11, and
 * requests sent as page tunnels: in-memory connections straight into the door, as the hub's plugin would send them.
 */
import { request } from 'node:http';
import { duplexPair, type Duplex } from 'node:stream';
import { sql } from 'kysely';
import type { TestServer } from '../../../test/harness.ts';
import type { TunnelTag } from '../../machines/tunnel-door.ts';
import { createPageDoor, type PageDoor } from '../page-door.ts';
import { pageIdentity } from '../page-identity.ts';

export interface PageAnswer {
  readonly status: number;
  readonly body: string;
}

export interface HostedPage {
  readonly door: PageDoor;
  /** One request through a page tunnel tagged `tag`. */
  call(tag: TunnelTag, method: string, path: string, body?: unknown): Promise<PageAnswer>;
  close(): void;
}

/** A page tunnel's tag; with `viewer`, as a 2.11 hub opens it for that hub person. */
export function pageTag(viewer?: { subject: string; name?: string; email?: string | null }): TunnelTag {
  return {
    tunnelId: `wt_${'A'.repeat(22)}`,
    agentId: viewer?.subject ?? 'hub-person',
    kind: 'page',
    ...(viewer === undefined
      ? {}
      : { viewer: { subject: viewer.subject, name: viewer.name ?? 'Hub Person', email: viewer.email ?? null } }),
  };
}

/** The link row (`hubName`, hub API `api`, paired by nobody recorded: the first person is its owner). */
export async function insertLink(t: TestServer, api = '2.11', hubName = 'Homelab Hub'): Promise<void> {
  await sql`insert into app_links (id, install_id, hub_url, hub_name, owner_name, linked_by_user_id, hub_version,
      hub_api_version, capabilities, heartbeat_ms, public_key, private_key_sealed, paired_at)
    values ('link', 'install-1', 'https://hub.example', ${hubName}, 'Alex', ${null}, '1.0.0', ${api},
      '["hostedUi"]', 1000, 'pk', 'sealed', ${t.now().toISOString()})`.execute(t.handle.db);
}

/** The door in front of `t` (which it makes listen), with the launch token `token` `t` was made with. */
export async function hostedPage(t: TestServer, token: string): Promise<HostedPage> {
  const engineUrl = await t.built.app.listen({ port: 0, host: '127.0.0.1' });
  const door = createPageDoor({
    engineUrl: () => engineUrl,
    engineToken: token,
    identity: (tag) => pageIdentity(t.handle.db, tag),
    log: { debug: () => undefined },
  });
  return {
    door,
    call: (tag, method, path, body) =>
      new Promise((resolve, reject) => {
        const connect = (): Duplex => {
          const [client, server] = duplexPair();
          door.accept(server, tag);
          return client;
        };
        const payload = body === undefined ? undefined : JSON.stringify(body);
        const req = request(
          {
            host: 'page.invalid',
            method,
            path,
            headers: payload === undefined ? {} : { 'content-type': 'application/json' },
            createConnection: connect,
          },
          (res) => {
            let text = '';
            res.setEncoding('utf8');
            res.on('data', (chunk: string) => {
              text += chunk;
            });
            res.on('end', () => {
              resolve({ status: res.statusCode ?? 0, body: text });
            });
          },
        );
        req.on('error', reject);
        req.end(payload);
      }),
    close: () => {
      door.closeAll();
    },
  };
}
