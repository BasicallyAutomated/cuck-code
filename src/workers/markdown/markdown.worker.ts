/**
 * markdown.worker entry: one self-contained bundle (worker.format 'iife'; no dynamic import, no
 * importScripts), spawned from the main thread by src/app/markdown/client.ts. It touches no DOM:
 * vite.config.ts resolves micromark's entity decoder to its plain (non-DOM) build for worker code.
 */
import { startMarkdownWorker } from './worker-main.ts';

// The dedicated worker global scope is the RPC port (postMessage + message events).
startMarkdownWorker(self);
