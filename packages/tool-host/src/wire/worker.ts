/**
 * The worker wire (protocol 1.2; docs/w0/A0.4-worker-transport.md): a paired machine holds ONE outbound WebSocket
 * to the hub and serves any number of tool-host sessions over it. The protocol types are ../protocol/worker.ts;
 * this is the behaviour, in five parts:
 *
 *   ./worker-mux.ts      the socket shape, binary chunking (no frame over 64 KiB), turns between sessions
 *   ./worker-journal.ts  the worker's journal (resume, `lost` after a restart), an in-memory journal, a socket pair
 *   ./worker-hub.ts      the hub's end: `WorkerLink`, one per machine, sessions as ordinary remote hosts
 *   ./worker-side.ts     the worker's end: `WorkerSide`, one host per session, journal before run, held results
 *   ./worker-transfer.ts sync and collect's request and answer (A3.5; the bytes go over HTTPS)
 *   ./worker-calls13.ts  protocol 1.3's lane and screenshot requests and answers (A3.13, A3.23)
 *
 * Authentication (pairing code, then the device key's challenge on every connect) runs BEFORE either end attaches
 * a socket; it belongs to the machines feature (server/features/machines/pairing.ts, packages/cli/src/worker/).
 */
export * from './worker-mux.ts';
export * from './worker-journal.ts';
export * from './worker-hub.ts';
export * from './worker-side.ts';
export * from './worker-transfer.ts';
export * from './worker-calls13.ts';
