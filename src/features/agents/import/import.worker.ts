/**
 * import.worker entry: one self-contained bundle (worker.format 'iife'; no dynamic import, no importScripts),
 * spawned from the main thread by ./client.ts while a file is read, and terminated after. It lives in the feature's
 * folder, so `pnpm feature:remove agents` takes it with the tab.
 */
import { startImportWorker } from './worker-main.ts';

// The dedicated worker global scope is the RPC port (postMessage + message events).
startImportWorker(self);
