/**
 * @cuckcode/sdk — a typed client for the app's API (built on src/api/contract, the same fragments the app uses),
 * with HTTP/SSE/WebSocket (the engine's launch token as the bearer) and in-process mock transports, and the
 * "remote model, local tools" agent-turn helper. Node-only pieces: ./node.ts. Examples: ../README.md.
 */
export { createClient, SdkError, type SdkClient, type Transport } from './client.ts';
export { httpTransport, mockTransport, type HttpTransportOptions, type MockTransportOptions } from './transports.ts';
export { loggingFetch, requestLine, type SdkLogger } from './log.ts';
export { partsOf, runAgentTurn, toCodeToolResult, type AgentTurnOptions, type LocalToolHost } from './agent.ts';
export type * from '../../../src/api/contract/index.ts';
