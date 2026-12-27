/**
 * `cuck serve` (L.10, finished by L.16 in ../commands/serve): re-exported here so the CLI's one entry (main.ts), `cuck
 * mcp` and the engine proof keep their import.
 */
export { serveMain, untilStopped, type EngineCommandDeps } from '../commands/serve/index.ts';
