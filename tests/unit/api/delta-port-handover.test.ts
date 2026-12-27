/**
 * createApiClient's delta-port handover (`attachDeltaPort`, for when markdown.worker respawned) over fake
 * api workers: the port reaches the ready worker; one handed over while no worker is ready goes to the
 * next generation (in its init, instead of a fresh `connectDeltaPort` channel, or right after its
 * handshake); the newest port always wins, so a generation that dies before its handshake cannot leave
 * the worker writing to an older port than the one markdown.worker reads; a port no worker will ever
 * read is closed.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApiClient, type ApiClientHandle } from '../../../src/api/index.ts';
import type { ApiSchema } from '../../../src/api/protocol.ts';
import { DEFAULT_SCENARIO } from '../../../src/mocks/scenario.ts';
import { createFakeWorker, type FakeWorker } from '../../../src/workers/rpc/rpc.test-helpers.ts';
import { createRpcServer, type RpcHandlers } from '../../../src/workers/rpc/server.ts';

interface Generation {
  readonly worker: FakeWorker;
  /** The delta port the generation got in its init. */
  initPort?: MessagePort;
  /** Ports it received through `attachDeltaPort`, in order. */
  readonly attached: MessagePort[];
}

const handles: ApiClientHandle[] = [];
const ports: MessagePort[] = [];

afterEach(() => {
  for (const handle of handles.splice(0)) handle.dispose();
  for (const port of ports.splice(0)) port.close();
});

function channelPort(): MessagePort {
  const channel = new MessageChannel();
  ports.push(channel.port1, channel.port2);
  return channel.port1;
}

function setup(options: { readonly silent?: (generation: number) => boolean } = {}) {
  const generations: Generation[] = [];
  const connected: MessagePort[] = [];
  const handle = createApiClient({
    scenario: DEFAULT_SCENARIO,
    seed: 1,
    deltaPort: channelPort(),
    connectDeltaPort: () => {
      const port = channelPort();
      connected.push(port);
      return port;
    },
    spawn: () => {
      const generation = generations.length + 1;
      const record: { worker?: FakeWorker; initPort?: MessagePort; attached: MessagePort[] } = { attached: [] };
      const worker = createFakeWorker((scope) => {
        if (options.silent?.(generation) === true) return;
        createRpcServer<ApiSchema>(scope, {
          name: `api-${String(generation)}`,
          log: () => undefined,
          onInit: (init) => {
            if (init.deltaPort) record.initPort = init.deltaPort;
            return { mode: 'mock', sealedGlobals: [] };
          },
          handlers: {
            attachDeltaPort: ({ port }) => {
              record.attached.push(port);
              return null;
            },
          } as Partial<RpcHandlers<ApiSchema>> as RpcHandlers<ApiSchema>,
        });
      });
      record.worker = worker;
      generations.push(record as Generation);
      return worker;
    },
  });
  handles.push(handle);
  const attach = (port: MessagePort): void => {
    if (!handle.attachDeltaPort) throw new Error('attachDeltaPort missing');
    handle.attachDeltaPort(port);
  };
  return { handle, generations, connected, attach };
}

const settle = (ms = 20): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

describe('createApiClient attachDeltaPort', () => {
  it('hands the port to the ready worker', async () => {
    const { handle, generations, attach } = setup();
    await handle.ready;
    const port = channelPort();
    attach(port);
    await vi.waitFor(() => {
      expect(generations[0]?.attached).toEqual([port]);
    });
  });

  it('a port handed over during the first handshake reaches the worker right after it', async () => {
    const { handle, generations, attach } = setup();
    const port = channelPort();
    attach(port);
    await handle.ready;
    await vi.waitFor(() => {
      expect(generations[0]?.attached).toEqual([port]);
    });
    expect(generations[0]?.initPort).toBeDefined();
    expect(generations[0]?.initPort).not.toBe(port);
  });

  it('while respawning, the newest port goes into the next init instead of a fresh channel', async () => {
    const { handle, generations, connected, attach } = setup();
    await handle.ready;
    generations[0]?.worker.fireError();
    const older = channelPort();
    const newer = channelPort();
    const closeOlder = vi.spyOn(older, 'close');
    attach(older);
    attach(newer);
    expect(closeOlder).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => {
      expect(generations[1]?.initPort).toBe(newer);
    });
    await settle();
    expect(connected).toEqual([]);
    expect(generations[1]?.attached).toEqual([]);
  });

  it('a generation that dies during its handshake cannot leave the next one on an older port', async () => {
    // Generation 2 never answers its handshake; generation 3 starts normally.
    const { handle, generations, connected, attach } = setup({ silent: (generation) => generation === 2 });
    await handle.ready;
    generations[0]?.worker.fireError();
    await vi.waitFor(() => {
      expect(generations).toHaveLength(2);
    });
    // Generation 2's init already took a fresh channel; markdown.worker then hands over a newer port.
    expect(connected).toHaveLength(1);
    const newest = channelPort();
    attach(newest);
    generations[1]?.worker.fireError();
    await vi.waitFor(
      () => {
        expect(generations[2]?.initPort).toBe(newest);
      },
      { timeout: 3_000 },
    );
    await settle();
    // No stale port follows it (a parked call would have switched generation 3 to an older port).
    expect(generations[2]?.attached).toEqual([]);
    expect(connected).toHaveLength(1);
  });

  it('closes a port no worker will read (disposed client)', () => {
    const { handle, attach } = setup();
    handle.dispose();
    const port = channelPort();
    const close = vi.spyOn(port, 'close');
    attach(port);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('closes a waiting port when the client is disposed before a worker takes it', async () => {
    const { handle, generations, attach } = setup();
    await handle.ready;
    generations[0]?.worker.fireError();
    const port = channelPort();
    const close = vi.spyOn(port, 'close');
    attach(port);
    expect(close).not.toHaveBeenCalled();
    handle.dispose();
    expect(close).toHaveBeenCalledTimes(1);
  });
});
